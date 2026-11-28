import org.gradle.api.tasks.Exec

configurations.maybeCreate("default")

val customAarPath = providers.gradleProperty("ragentQuicAarPath").orNull
val aarFile = if (!customAarPath.isNullOrBlank()) {
    rootProject.file(customAarPath)
} else {
    rootProject.file("core/p2p/libs/ragent-quic-p2p.aar")
}
val buildScript = File(rootProject.projectDir.parentFile, "scripts/build-android-quic-aar.ps1")

val ensureQuicP2pAar = tasks.register<Exec>("ensureQuicP2pAar") {
    onlyIf { !aarFile.isFile || aarFile.length() == 0L }
    commandLine(
        "pwsh",
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        buildScript.absolutePath,
        "-OutputPath",
        aarFile.absolutePath,
    )
    outputs.file(aarFile)
}

artifacts.add("default", aarFile) {
    builtBy(ensureQuicP2pAar)
}
