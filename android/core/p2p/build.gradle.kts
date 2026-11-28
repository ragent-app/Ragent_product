plugins {
    alias(libs.plugins.android.library)

    alias(libs.plugins.kotlin.serialization)
}

android {
    namespace = "com.andysagent.ragent.core.p2p"
    compileSdk = 37
    defaultConfig { minSdk = 26 }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

val ensureQuicP2pAar = tasks.register("ensureQuicP2pAar") {
    dependsOn(":core:p2p-native:ensureQuicP2pAar")
}

tasks.configureEach {
    if (name == "preBuild") {
        dependsOn(ensureQuicP2pAar)
    }
}

dependencies {
    implementation(project(":core:p2p-native"))
    implementation(libs.okhttp)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.android)

    testImplementation(libs.okhttp.mockwebserver)
    testImplementation(libs.kotlin.test.junit)
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.9.0")
    // Android provides org.json at runtime; JVM tests need this explicit dependency.
    testImplementation("org.json:json:20231013")
}
