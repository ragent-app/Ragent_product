package com.andysagent.ragent.core.designsystem

import androidx.annotation.DrawableRes
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.Dp

/** Align the body of the mark, leaving its detached dot outside the alignment bounds. */
@Composable
fun AgentoAccountMark(size: Dp, darkBackground: Boolean = LocalRagentColors.current.canvas.red < .5f) {
    // The two-tone drawable places the body at (22, 29) in a 50 × 50 viewport.
    val artwork = if (darkBackground) R.drawable.agento_ragent_brand_dark else R.drawable.agento_ragent_brand
    Icon(
        painter = painterResource(artwork),
        contentDescription = null,
        modifier = Modifier.size(size).absoluteOffset(x = size * .06f, y = size * -.08f),
        tint = Color.Unspecified,
    )
}

/**
 * Filled glyphs shared with static/web-remote/icons.js. Attribution is
 * bundled in assets/ICONS-NOTICE.txt. Retain product colors on brand marks.
 */
enum class AgentoWebGlyph(@DrawableRes val resource: Int) {
    Menu(R.drawable.agento_menu),
    Home(R.drawable.agento_home),
    Agent(R.drawable.agento_sparkle_solid),
    Settings(R.drawable.agento_gear_solid),
    Palette(R.drawable.agento_palette_solid),
    Language(R.drawable.agento_language_solid),
    Folder(R.drawable.agento_folder_solid),
    FolderPlus(R.drawable.agento_folder_plus),
    Search(R.drawable.agento_search),
    Plus(R.drawable.agento_plus),
    Back(R.drawable.agento_arrow_left),
    ChevronRight(R.drawable.agento_chevron_right),
    ChevronDown(R.drawable.agento_chevron_down),
    More(R.drawable.agento_more_horizontal),
    Edit(R.drawable.agento_edit),
    Refresh(R.drawable.agento_refresh),
    Monitor(R.drawable.agento_monitor),
    MonitorPlus(R.drawable.agento_monitor_plus),
    Terminal(R.drawable.agento_terminal),
    File(R.drawable.agento_file),
    Send(R.drawable.agento_send),
    Maximize(R.drawable.agento_maximize),
    Shield(R.drawable.agento_shield),
    ShieldSolid(R.drawable.agento_shield_solid),
    Share(R.drawable.agento_share),
    Device(R.drawable.agento_device),
    Check(R.drawable.agento_check),
    Info(R.drawable.agento_info),
    Bell(R.drawable.agento_bell),
    Clock(R.drawable.agento_clock),
    Stop(R.drawable.agento_stop),
    Chat(R.drawable.agento_new_chat),
    Qr(R.drawable.agento_qr),
    ChatBubble(R.drawable.agento_chat_bubble_solid),
    TriangleSend(R.drawable.agento_triangle_send),
    TargetArrow(R.drawable.agento_target_arrow),
    Copy(R.drawable.agento_copy),
    Fork(R.drawable.agento_fork),
    Report(R.drawable.agento_report),
    Pin(R.drawable.agento_pin),
    Play(R.drawable.agento_play),
    Pause(R.drawable.agento_pause),
    Close(R.drawable.agento_close),
    Bolt(R.drawable.agento_bolt),
    Image(R.drawable.agento_image),
    Microphone(R.drawable.agento_microphone),
    Trash(R.drawable.agento_trash),
    UsageStats(R.drawable.agento_usage_stats),
    Globe(R.drawable.agento_globe),
    ExternalLink(R.drawable.agento_external_link),
    SiteGitHub(R.drawable.agento_site_github),
    SitePackage(R.drawable.agento_site_package),
    SiteCloud(R.drawable.agento_site_cloud),
    SiteVideo(R.drawable.agento_site_video),
    SiteDoc(R.drawable.agento_site_doc),
    SiteSocial(R.drawable.agento_site_social),
    Ragent(R.drawable.agento_ragent),
    RagentBrand(R.drawable.agento_ragent_brand),
    AudioLines(R.drawable.agento_audio_lines),
    ArrowUp(R.drawable.agento_arrow_up),
    Camera(R.drawable.agento_camera),
    Users(R.drawable.agento_users),
    Brain(R.drawable.agento_brain),
    ChevronLeft(R.drawable.agento_chevron_left),
    ChevronUp(R.drawable.agento_chevron_up),
    User(R.drawable.agento_user),
    Layer(R.drawable.agento_layer),
    Minimize(R.drawable.agento_minimize),
    Paperclip(R.drawable.agento_paperclip),
    CornerDownLeft(R.drawable.agento_corner_down_left),
    Mail(R.drawable.agento_mail),
    Key(R.drawable.agento_key),
    Fingerprint(R.drawable.agento_fingerprint),
    SignOut(R.drawable.agento_sign_out),
    CheckCircle(R.drawable.agento_check_circle),
    Sparkles(R.drawable.agento_sparkles),
    MarkClaude(R.drawable.agento_mark_claude),
    MarkCodex(R.drawable.agento_mark_codex),
    Archive(R.drawable.agento_archive),
    Inbox(R.drawable.agento_inbox),
    Bot(R.drawable.agento_bot),
    Sliders(R.drawable.agento_sliders),
    Help(R.drawable.agento_help),
    Cpu(R.drawable.agento_cpu),
    Guide(R.drawable.agento_guide),
    Moon(R.drawable.agento_moon),
    Laptop(R.drawable.agento_laptop),
    Question(R.drawable.agento_question),
    ShareNodes(R.drawable.agento_share_nodes),
    Loader(R.drawable.agento_loader),
    Calendar(R.drawable.agento_calendar),
    ScanLine(R.drawable.agento_scan_line),
    UserCircle(R.drawable.agento_user_circle),
    Download(R.drawable.agento_download),
    Keyboard(R.drawable.agento_keyboard),
}

@Composable
fun AgentoWebIcon(
    glyph: AgentoWebGlyph,
    contentDescription: String?,
    modifier: Modifier = Modifier,
    tint: Color = LocalContentColor.current,
) {
    // An explicit in-app appearance can differ from Android's night qualifier.
    val resource = if (LocalRagentColors.current.canvas.red < .5f) when (glyph) {
        AgentoWebGlyph.Folder -> R.drawable.agento_folder_solid_dark
        AgentoWebGlyph.RagentBrand -> R.drawable.agento_ragent_brand_dark
        else -> glyph.resource
    } else glyph.resource
    Icon(
        painter = painterResource(resource),
        contentDescription = contentDescription,
        modifier = modifier,
        tint = when (glyph) {
            AgentoWebGlyph.Folder, AgentoWebGlyph.MarkCodex,
            AgentoWebGlyph.MarkClaude, AgentoWebGlyph.RagentBrand -> Color.Unspecified
            else -> tint
        },
    )
}
