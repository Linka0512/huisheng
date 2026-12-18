plugins {
    id("com.android.application") version "8.9.2"
    id("org.jetbrains.kotlin.android") version "2.1.20"
}

val releaseVersion = file("../VERSION").readText().trim()
val (major, minor, patch) = releaseVersion.split(".").map(String::toInt)
val signingFile = System.getenv("ANDROID_SIGNING_FILE")

kotlin { jvmToolchain(17) }

android {
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    namespace = "com.linka.huisheng"
    compileSdk = 35
    defaultConfig {
        applicationId = "com.linka.huisheng"
        minSdk = 26
        targetSdk = 35
        versionName = releaseVersion
        versionCode = major * 1000000 + minor * 1000 + patch
        ndk.abiFilters += "arm64-v8a"
    }
    androidResources.noCompress += "onnx"
    buildTypes {
        getByName("release") {
            if (signingFile != null) {
                signingConfig = signingConfigs.create("production") {
                    storeFile = file(signingFile)
                    storePassword = System.getenv("ANDROID_STORE_PASSWORD")
                    keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                    keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
                }
            } else {
                applicationIdSuffix = ".preview"
                signingConfig = signingConfigs.getByName("debug")
            }
        }
    }
}

dependencies {
    implementation(files("libs/sherpa.aar"))
}
