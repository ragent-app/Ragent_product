# Stacktraces & Kotlin / Reflection metadata
-keepattributes SourceFile,LineNumberTable,*Annotation*,Signature,InnerClasses,EnclosingMethod

# Gomobile QUIC P2P AAR (core/p2p/libs/ragent-quic-p2p.aar)
-keep class go.** { *; }
-keep class mobile.** { *; }
-dontwarn go.**
-dontwarn mobile.**

# AIDL interfaces & Binder stubs/proxies
-keep class com.andysagent.ragent.IDocumentExport** { *; }
-keep class com.agentoncloud.android.api.** { *; }
-keep class * implements android.os.IInterface { *; }

# kotlinx.serialization
-dontnote kotlinx.serialization.SerializationKt
-keep,includedescriptorclasses class **$$serializer { *; }
-keepclassmembers class * {
    *** Companion;
}
-keepclasseswithmembers class * {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep @kotlinx.serialization.Serializable class ** { *; }

# Room
-keep @androidx.room.Entity class ** { *; }
-keep @androidx.room.Dao interface ** { *; }
-keep class * extends androidx.room.RoomDatabase
-keepclassmembers class * extends androidx.room.RoomDatabase {
    <init>(...);
}
-keep class * extends androidx.room.RoomDatabase$Callback { *; }
-keep class **_Impl { *; }
-keep class **_Impl$* { *; }
-dontwarn androidx.room.**

# Android manifest components & AppFunctions
-keep public class * extends android.app.Application
-keep public class * extends android.app.Activity
-keep public class * extends android.app.Service
-keep public class * extends android.app.job.JobService
-keep public class * extends android.content.BroadcastReceiver
-keep public class * extends android.content.ContentProvider
-keep class com.andysagent.ragent.integration.appfunctions.** { *; }
-keep class appfunctions_aggregated_deps.** { *; }

# Firebase Messaging
-keep class com.google.firebase.messaging.** { *; }
-keep class com.andysagent.ragent.RagentFirebaseMessagingService { *; }
-dontwarn com.google.firebase.**
-dontwarn com.google.android.gms.**

# Credential Manager & Google Identity
-keep class androidx.credentials.** { *; }
-keep class com.google.android.libraries.identity.googleid.** { *; }
-dontwarn androidx.credentials.**
-dontwarn com.google.android.libraries.identity.googleid.**

# OkHttp / Okio
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn javax.annotation.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
-dontwarn org.codehaus.mojo.animal_sniffer.**
-keepnames class okhttp3.internal.publicsuffix.PublicSuffixDatabase

# EdDSA (net.i2p.crypto.eddsa)
-keep class net.i2p.crypto.eddsa.** { *; }
-dontwarn net.i2p.crypto.eddsa.**

# CameraX & MLKit Barcode Scanning
-keep class androidx.camera.** { *; }
-dontwarn androidx.camera.**
-keep class com.google.mlkit.** { *; }
-dontwarn com.google.mlkit.**
-dontwarn com.google.android.datatransport.**

# Google Play In-App Updates (play flavor only)
-keep class com.google.android.play.core.** { *; }
-dontwarn com.google.android.play.core.**
