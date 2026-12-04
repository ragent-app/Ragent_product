//go:build windows

package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	createDetachedProcess = 0x00000008
	createNewProcessGroup = 0x00000200
)

var (
	ownerHostKernel32     = windows.NewLazySystemDLL("kernel32.dll")
	ownerHostWaitPipeProc = ownerHostKernel32.NewProc("WaitNamedPipeW")
)

type cachedOwnerSessionHost struct {
	info       ownerSessionHostInfo
	procHandle windows.Handle
}

var (
	ownerSessionHostMu    sync.Mutex
	ownerSessionHostState *cachedOwnerSessionHost
)

func randomOwnerHostHex(bytesLen int) (string, error) {
	buf := make([]byte, bytesLen)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

func waitNamedPipeReady(pipeName string, timeoutMS uint32) bool {
	ptr, err := windows.UTF16PtrFromString(`\\.\pipe\` + pipeName)
	if err != nil {
		return false
	}
	r1, _, _ := ownerHostWaitPipeProc.Call(uintptr(unsafe.Pointer(ptr)), uintptr(timeoutMS))
	return r1 != 0
}

func isCachedOwnerHostAlive(cached *cachedOwnerSessionHost, ownerSID string, source ownerTokenSource) bool {
	if cached == nil || cached.procHandle == 0 || !strings.EqualFold(cached.info.OwnerSID, ownerSID) {
		return false
	}
	waitResult, err := windows.WaitForSingleObject(cached.procHandle, 0)
	if err != nil || waitResult != uint32(windows.WAIT_TIMEOUT) {
		return false
	}
	sessionID, err := source.discover(ownerSID)
	if err != nil || sessionID != cached.info.SessionID {
		return false
	}
	return waitNamedPipeReady(cached.info.PipeName, 100)
}

func buildOwnerHostEnvironment(userEnv []string, overrides map[string]string) ([]uint16, error) {
	merged := make([]string, 0, len(userEnv)+len(overrides))
	skip := make(map[string]struct{}, len(overrides))
	for k := range overrides {
		skip[strings.ToUpper(k)] = struct{}{}
	}
	for _, entry := range userEnv {
		key, _, ok := strings.Cut(entry, "=")
		if !ok || strings.ContainsRune(entry, '\x00') {
			continue
		}
		if _, found := skip[strings.ToUpper(key)]; found {
			continue
		}
		merged = append(merged, entry)
	}
	for k, v := range overrides {
		if strings.ContainsRune(k, '\x00') || strings.ContainsRune(v, '\x00') {
			return nil, errors.New("invalid environment value")
		}
		merged = append(merged, k+"="+v)
	}
	var block []uint16
	for _, item := range merged {
		u16, err := windows.UTF16FromString(item)
		if err != nil {
			return nil, err
		}
		block = append(block, u16...)
	}
	block = append(block, 0)
	return block, nil
}

func lookupOptionalServiceSID(account string) string {
	sid, _, _, err := windows.LookupSID("", account)
	if err != nil || sid == nil {
		return ""
	}
	return sid.String()
}

func spawnOwnerDetachedProcess(token windows.Token, executable, commandLine string, envBlock *uint16, cwd string) (windows.Handle, uint32, error) {
	if token == 0 || !filepath.IsAbs(executable) || !filepath.IsAbs(cwd) || envBlock == nil {
		return 0, 0, errOwnerSessionUnavailable
	}
	exePtr, err := windows.UTF16PtrFromString(executable)
	if err != nil {
		return 0, 0, err
	}
	cmdPtr, err := windows.UTF16PtrFromString(commandLine)
	if err != nil {
		return 0, 0, err
	}
	cwdPtr, err := windows.UTF16PtrFromString(cwd)
	if err != nil {
		return 0, 0, err
	}
	desktopPtr, err := windows.UTF16PtrFromString(`WinSta0\Default`)
	if err != nil {
		return 0, 0, err
	}
	var startup windows.StartupInfo
	startup.Cb = uint32(unsafe.Sizeof(startup))
	startup.Flags = windows.STARTF_USESHOWWINDOW
	startup.ShowWindow = windows.SW_HIDE
	startup.Desktop = desktopPtr

	var procInfo windows.ProcessInformation
	flags := uint32(windows.CREATE_UNICODE_ENVIRONMENT | windows.CREATE_NO_WINDOW | createNewProcessGroup | createDetachedProcess)
	if err := windows.CreateProcessAsUser(token, exePtr, cmdPtr, nil, nil, false, flags, envBlock, cwdPtr, &startup, &procInfo); err != nil {
		return 0, 0, err
	}
	_ = windows.CloseHandle(procInfo.Thread)
	return procInfo.Process, procInfo.ProcessId, nil
}

// ensureInstalledOwnerSessionHost keeps a single non-elevated owner-session
// Node host running inside the logged-in desktop owner's Windows session.
// Services in Session 0 delegate Codex broker and provider child launches to
// this host so developer toolchains run with owner filesystem ACLs instead of
// virtual NT SERVICE identities.
func ensureInstalledOwnerSessionHost(ctx context.Context, ownerSID string) (*ownerSessionHostInfo, error) {
	ownerSessionHostMu.Lock()
	defer ownerSessionHostMu.Unlock()

	source := windowsOwnerTokenSource()
	if isCachedOwnerHostAlive(ownerSessionHostState, ownerSID, source) {
		copyInfo := ownerSessionHostState.info
		return &copyInfo, nil
	}
	if ownerSessionHostState != nil && ownerSessionHostState.procHandle != 0 {
		_ = windows.CloseHandle(ownerSessionHostState.procHandle)
		ownerSessionHostState = nil
	}

	exe, err := os.Executable()
	if err != nil {
		return nil, errOwnerSessionUnavailable
	}
	product, payload, _, err := installedRuntimePaths(exe)
	if err != nil {
		return nil, errOwnerSessionUnavailable
	}
	for path := filepath.Dir(product); ; path = filepath.Dir(path) {
		if verifyInstallAncestor(path) != nil {
			return nil, errOwnerSessionUnavailable
		}
		if path == filepath.Dir(path) {
			break
		}
	}
	chatDir := filepath.Join(payload, "chat")
	for _, dir := range []string{product, payload, chatDir} {
		if verifyRuntimeDirectoryACL(dir) != nil {
			return nil, errOwnerSessionUnavailable
		}
	}
	nodeExe := filepath.Join(payload, "node.exe")
	hostScript := filepath.Join(chatDir, "windows-owner-runner-host.mjs")
	for _, file := range []string{nodeExe, hostScript} {
		info, statErr := os.Lstat(file)
		if statErr != nil || info.Mode()&os.ModeSymlink != 0 || !info.Mode().IsRegular() {
			return nil, errOwnerSessionUnavailable
		}
		sd, sdErr := windows.GetNamedSecurityInfo(file, windows.SE_FILE_OBJECT, windows.OWNER_SECURITY_INFORMATION|windows.DACL_SECURITY_INFORMATION)
		if sdErr != nil || validateOwnerPolicySecurity(sd, false) != nil {
			return nil, errOwnerSessionUnavailable
		}
	}

	token, sessionID, err := acquireOwnerSessionToken(ownerSID, source)
	if err != nil {
		return nil, err
	}
	defer source.close(token)

	userEnv, err := token.Environ(false)
	if err != nil {
		return nil, errOwnerSessionUnavailable
	}
	userProfile := ""
	for _, item := range userEnv {
		if k, v, ok := strings.Cut(item, "="); ok && strings.EqualFold(k, "USERPROFILE") && filepath.IsAbs(v) {
			userProfile = v
			break
		}
	}
	if userProfile == "" {
		userProfile = payload
	}

	pipeHex, err := randomOwnerHostHex(16)
	if err != nil {
		return nil, errOwnerSessionUnavailable
	}
	authToken, err := randomOwnerHostHex(32)
	if err != nil {
		return nil, errOwnerSessionUnavailable
	}
	pipeName := "ragent-owner-host-" + pipeHex

	overrides := map[string]string{
		"RAGENT_OWNER_HOST_PIPE":          pipeName,
		"RAGENT_OWNER_HOST_TOKEN":         authToken,
		"RAGENT_OWNER_SID":                ownerSID,
		"RAGENT_WINDOWS_PRODUCT_ROOT":     product,
		"RAGENT_CONTROL_PLANE_SID":        lookupOptionalServiceSID(`NT SERVICE\Ragent-ControlPlane`),
		"RAGENT_RUNNER_SUPERVISOR_SID":    lookupOptionalServiceSID(`NT SERVICE\Ragent-RunnerSupervisor`),
	}
	envBlock, err := buildOwnerHostEnvironment(userEnv, overrides)
	if err != nil || len(envBlock) == 0 {
		return nil, errOwnerSessionUnavailable
	}

	fresh, currentSession, err := acquireOwnerSessionToken(ownerSID, source)
	if err != nil {
		return nil, errOwnerSessionUnavailable
	}
	consistent := currentSession == sessionID && source.sameLogon(token, fresh)
	_ = source.close(fresh)
	if !consistent {
		return nil, errOwnerSessionUnavailable
	}

	cmdLine := windows.EscapeArg(nodeExe) + " " + windows.EscapeArg(hostScript)
	procHandle, pid, err := spawnOwnerDetachedProcess(token, nodeExe, cmdLine, &envBlock[0], userProfile)
	if err != nil {
		return nil, err
	}

	deadline := time.Now().Add(5 * time.Second)
	for {
		if ctx != nil && ctx.Err() != nil {
			_ = windows.TerminateProcess(procHandle, 1)
			_ = windows.CloseHandle(procHandle)
			return nil, ctx.Err()
		}
		if waitNamedPipeReady(pipeName, 100) {
			break
		}
		waitResult, waitErr := windows.WaitForSingleObject(procHandle, 0)
		if waitErr != nil || waitResult != uint32(windows.WAIT_TIMEOUT) {
			_ = windows.CloseHandle(procHandle)
			return nil, errOwnerSessionUnavailable
		}
		if time.Now().After(deadline) {
			_ = windows.TerminateProcess(procHandle, 1)
			_ = windows.CloseHandle(procHandle)
			return nil, errOwnerSessionUnavailable
		}
		time.Sleep(50 * time.Millisecond)
	}

	info := ownerSessionHostInfo{
		PipeName:  pipeName,
		PID:       pid,
		SessionID: sessionID,
		OwnerSID:  ownerSID,
		AuthToken: authToken,
	}
	ownerSessionHostState = &cachedOwnerSessionHost{
		info:       info,
		procHandle: procHandle,
	}
	return &info, nil
}
