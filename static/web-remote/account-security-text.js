import { getLocale } from './i18n.js';

const locales = ['en', 'zh-CN', 'zh-TW', 'ja', 'ko', 'es', 'fr'];
const labels = {
  emailInvalid: ['Enter a valid email address.','请输入有效的邮箱地址。','請輸入有效的電子郵件地址。','有効なメールアドレスを入力してください。','유효한 이메일 주소를 입력해 주세요.','Introduce un correo electrónico válido.','Saisissez une adresse e-mail valide.'],
  emailTaken: ['This email is already registered. Sign in or reset your password.','该邮箱已注册，请登录或重置密码。','此信箱已註冊，請登入或重設密碼。','このメールアドレスは登録済みです。ログインするか、パスワードを再設定してください。','이미 가입한 이메일입니다. 로그인하거나 비밀번호를 재설정하세요.','Este correo ya está registrado. Inicia sesión o restablece tu contraseña.','Cette adresse est déjà enregistrée. Connectez-vous ou réinitialisez votre mot de passe.'],
  codeWait: ['Wait for the countdown to end before requesting another code.','请在倒计时结束后重新发送验证码。','請在倒數結束後重新傳送驗證碼。','カウントダウンが終わってから再送してください。','카운트다운이 끝나면 코드를 다시 요청하세요.','Espera a que termine la cuenta atrás para pedir otro código.','Attendez la fin du compte à rebours pour demander un autre code.'],
  codeInvalid: ['Incorrect code. Check the latest email.','验证码有误，请查看最新邮件。','驗證碼有誤，請查看最新郵件。','コードが正しくありません。最新のメールをご確認ください。','코드가 올바르지 않습니다. 최근 이메일을 확인하세요.','Código incorrecto. Revisa el último correo.','Code incorrect. Vérifiez le dernier e-mail.'],
  codeExpired: ['This code is no longer valid. Request a new one.','验证码已失效，请重新获取。','驗證碼已失效，請重新取得。','無効なコードです。新しいコードをリクエストしてください。','코드가 만료되었습니다. 새 코드를 요청하세요.','Este código ya no es válido. Solicita otro.','Ce code n’est plus valide. Demandez-en un autre.'],
  title: ['Two-step verification','二次验证','兩步驟驗證','2 段階認証','2단계 인증','Verificación en dos pasos','Validation en deux étapes'],
  login: ['Sign in with a passkey','使用通行密钥登录','使用通行密鑰登入','パスキーでログイン','패스키로 로그인','Usar una llave de acceso','Utiliser une clé d’accès'],
  passkey: ['Passkey','通行密钥','通行密鑰','パスキー','패스키','Llave de acceso','Clé d’accès'],
  email: ['Email code','邮箱验证码','電子郵件驗證碼','メール認証コード','이메일 인증 코드','Código por correo','Code par e-mail'],
  totp: ['Authenticator app','身份验证器','驗證器應用程式','認証アプリ','인증 앱','Aplicación de autenticación','Application d’authentification'],
  recommended: ['Recommended','推荐','推薦','おすすめ','추천','Recomendada','Recommandée'],
  passkeyHint: ['Use your face, fingerprint or screen lock','使用面容、指纹或锁屏密码','使用臉部、指紋或螢幕鎖定密碼','顔や指紋、画面ロックで確認','얼굴, 지문 또는 화면 잠금 사용','Usa tu cara, huella o bloqueo de pantalla','Utilisez votre visage, empreinte ou verrouillage d’écran'],
  emailHint: ['Get a code at your account email','将验证码发送到账号邮箱','將驗證碼傳送到帳號信箱','登録メールアドレスにコードを送信','계정 이메일로 인증 코드 받기','Recibe un código en tu correo','Recevez un code à votre adresse e-mail'],
  totpHint: ['Enter the 6-digit code from your app','输入验证器中的 6 位动态码','輸入驗證器中的 6 位動態碼','アプリの 6 桁のコードを入力','앱에서 6자리 인증 코드 입력','Introduce los 6 dígitos de la aplicación','Saisissez les 6 chiffres de l’application'],
  choose: ['Choose a way to verify your identity.','请选择一种方式验证身份。','請選擇一種驗證身分的方式。','本人確認の方法を選択してください。','본인 확인 방법을 선택하세요.','Elige cómo verificar tu identidad.','Choisissez un moyen de vérifier votre identité.'],
  settings: ['After entering your password, verify with any enabled method. You can also sign in directly with a passkey.','输入密码后，可任选一种已开启的方式验证。也可以用通行密钥直接登录。','輸入密碼後，可選擇任一已開啟的驗證方式。也可以直接用通行密鑰登入。','パスワードの後に有効な方法のいずれかで本人確認します。パスキーで直接ログインすることもできます。','비밀번호 입력 후 설정한 방법 중 하나로 인증하세요. 패스키로 바로 로그인할 수도 있습니다.','Tras introducir la contraseña, usa un método activado. También puedes iniciar sesión directamente con una llave de acceso.','Après le mot de passe, utilisez l’une des méthodes activées. Vous pouvez aussi vous connecter directement avec une clé d’accès.'],
  configure: ['Set up','设置','設定','設定','설정','Configurar','Configurer'],
  enabled: ['On','已开启','已開啟','有効','사용 중','Activado','Activé'],
  enable: ['Enable','开启','開啟','有効にする','사용','Activar','Activer'],
  disable: ['Turn off','关闭','關閉','無効にする','사용 중지','Desactivar','Désactiver'],
  confirmPassword: ['Enter your Ragent password to continue.','输入 Ragent 账号密码以继续。','請輸入 Ragent 帳號密碼以繼續。','Ragent のパスワードを入力してください。','Ragent 비밀번호를 입력하세요.','Introduce tu contraseña de Ragent.','Saisissez votre mot de passe Ragent.'],
  last: ['This is your last method. Turning it off will disable two-step verification.','这是最后一种验证方式，关闭后将停用二次验证。','這是最後一種驗證方式，關閉後將停用兩步驟驗證。','最後の方法を無効にすると 2 段階認証も無効になります。','마지막 방법을 해제하면 2단계 인증이 꺼집니다.','Al desactivar el último método se desactiva la verificación en dos pasos.','Désactiver la dernière méthode désactive aussi la validation en deux étapes.'],
  removeKey: ['You will no longer be able to sign in with this passkey.','关闭后，这枚通行密钥也不能再用于直接登录。','關閉後，這組通行密鑰也無法再直接登入。','このパスキーでログインできなくなります。','이 패스키로 더 이상 로그인할 수 없습니다.','Ya no podrás acceder con esta llave.','Cette clé ne permettra plus de vous connecter.'],
  create: ['Create passkey','创建通行密钥','建立通行密鑰','パスキーを作成','패스키 만들기','Crear llave de acceso','Créer une clé d’accès'],
  scan: ['Scan this QR code in your authenticator or enter the key manually. Then enter the 6-digit code.','用身份验证器扫码或手动输入密钥，再填写 6 位动态码。','用驗證器掃描 QR 碼或手動輸入密鑰，再填入 6 位動態碼。','認証アプリで QR コードを読み取るかキーを手入力し、6 桁のコードを入力してください。','인증 앱으로 QR 코드를 스캔하거나 키를 직접 입력한 후 6자리 코드를 입력하세요.','Escanea el QR o introduce la clave en la aplicación de autenticación y escribe los 6 dígitos.','Scannez le QR code ou saisissez la clé dans l’application, puis entrez les 6 chiffres.'],
  manual: ['Manual setup key','手动输入密钥','手動輸入密鑰','手動入力用のキー','직접 입력 키','Clave manual','Clé de configuration manuelle'],
  verify: ['Verify','验证','驗證','確認','확인','Verificar','Vérifier'],
  other: ['Use another method','换一种方式','改用其他方式','別の方法を使う','다른 방법 사용','Usar otro método','Utiliser une autre méthode'],
  invalid: ['Verification failed. Try again.','验证未通过，请重试。','驗證未通過，請重試。','認証できませんでした。もう一度お試しください。','인증에 실패했습니다. 다시 시도하세요.','No se pudo verificar. Inténtalo de nuevo.','Échec de la vérification. Réessayez.'],
  expired: ['Verification expired. Start again.','验证已过期，请重新开始。','驗證已過期，請重新開始。','期限切れです。最初からやり直してください。','인증이 만료되었습니다. 다시 시작하세요.','La solicitud ha caducado. Vuelve a empezar.','La demande a expiré. Recommencez.'],
  limit: ['Too many attempts. Try again later.','操作过于频繁，请稍后重试。','操作過於頻繁，請稍後重試。','しばらくしてから再度お試しください。','잠시 후 다시 시도하세요.','Demasiados intentos. Espera un momento.','Trop de tentatives. Réessayez plus tard.'],
  unavailable: ['This method is unavailable.','此方式暂不可用。','此方式暫時無法使用。','この方法は利用できません。','이 방법을 사용할 수 없습니다.','Este método no está disponible.','Cette méthode est indisponible.'],
  canceled: ['Passkey sign-in was canceled or unavailable.','通行密钥操作已取消或不可用。','通行密鑰操作已取消或無法使用。','パスキーをキャンセルしたか、利用できません。','패스키 작업이 취소되었거나 사용할 수 없습니다.','Se canceló la operación o la llave no está disponible.','Opération annulée ou clé indisponible.'],
  accountOnly: ['Two-step verification is available for Ragent email and password accounts.','仅使用邮箱和密码登录的 Ragent 账号可设置二次验证。','僅使用電子郵件與密碼登入的 Ragent 帳號可設定兩步驟驗證。','メールとパスワードでログインする Ragent アカウントのみ設定できます。','이메일과 비밀번호로 로그인하는 Ragent 계정만 설정할 수 있습니다.','Disponible para cuentas de Ragent con correo y contraseña.','Disponible pour les comptes Ragent avec e-mail et mot de passe.'],
  lastChange: ['Verification settings updated','验证设置已更新','驗證設定已更新','認証設定を更新しました','인증 설정이 변경되었습니다','Verificación actualizada','Paramètres mis à jour'],
};

const AUTH_METHOD_ICONS = Object.freeze({
  passkey: 'key-round',
  email: 'mail',
  totp: 'smartphone',
});

export function authMethodIcon(method) {
  return AUTH_METHOD_ICONS[method] || 'key-round';
}

export function securityText(key) {
  const row = labels[key];
  return row?.[locales.indexOf(getLocale())] ?? row?.[0] ?? '';
}
