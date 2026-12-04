import java.util.Properties

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// Firebase (push) needs google-services.json, which isn't in the repo. Without
// it the build still works and push just stays off: PushService catches the
// failed Firebase.initializeApp.
val hasGoogleServicesJson = file("google-services.json").exists() ||
    fileTree("src") { include("**/google-services.json") }.files.isNotEmpty()
if (hasGoogleServicesJson) {
    apply(plugin = "com.google.gms.google-services")
} else {
    logger.lifecycle("google-services.json not found: building without Firebase (push disabled).")
}

android {
    namespace = "com.mauriciorossdev.yggdrasil"
    // permission_handler_android (voice input, home-screen-voice-input-ux.md)
    // requires compileSdk 37 — flutter.compileSdkVersion still defaults to 36.
    compileSdk = 37
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
        manifestPlaceholders["appLabel"] = "Yggdrasil"
    }

    // `full` is the build of GitHub Releases and sideloading: every permission.
    // `play` is the Google Play build: its own package name and a manifest
    // without the permissions Play restricts (src/play/AndroidManifest.xml).
    // pubspec.yaml sets `default-flavor: full`, so a bare `flutter build` stays
    // the full app; Play is `flutter build appbundle --flavor play`.
    flavorDimensions += "dist"
    productFlavors {
        create("full") {
            dimension = "dist"
            applicationId = "com.mauriciorossdev.yggdrasil"
        }
        create("play") {
            dimension = "dist"
            applicationId = "dev.yggdrasil_os.app"
        }
    }

    // Release signing, one key per flavor. Each reads `android/key-<flavor>.properties`
    // (gitignored; copy key-<flavor>.properties.example). Without the file the
    // release build falls back to the debug key and says so, so
    // `flutter run --release` keeps working. Never publish such an APK.
    //   full -> GitHub Releases / sideload. This key is the app's permanent
    //           identity: lose it or change it and nobody can update in place.
    //   play -> the Play *upload* key (Play re-signs with its own key).
    // They are separate keys on purpose.
    fun releaseSigning(flavor: String): com.android.build.api.dsl.ApkSigningConfig {
        val file = rootProject.file("key-$flavor.properties")
        val debug = signingConfigs.getByName("debug")
        if (!file.exists()) {
            logger.lifecycle("WARNING: ${file.name} not found: the $flavor release build is signed with the DEBUG key. Do not publish it.")
            return debug
        }
        val props = Properties().apply { file.inputStream().use { load(it) } }
        val missing = listOf("storeFile", "storePassword", "keyAlias", "keyPassword").filter { props.getProperty(it).isNullOrBlank() }
        if (missing.isNotEmpty()) throw GradleException("${file.name} is missing: ${missing.joinToString()}")
        return signingConfigs.create("${flavor}Release") {
            // A relative storeFile is resolved from the android/ folder.
            storeFile = rootProject.file(props.getProperty("storeFile"))
            storePassword = props.getProperty("storePassword")
            keyAlias = props.getProperty("keyAlias")
            keyPassword = props.getProperty("keyPassword")
        }
    }

    productFlavors.getByName("full").signingConfig = releaseSigning("full")
    productFlavors.getByName("play").signingConfig = releaseSigning("play")

    buildTypes {
        debug {
            // Lets a debug build install next to the release app (different signing key).
            // src/debug/google-services.json carries the matching Firebase client.
            applicationIdSuffix = ".dev"
            manifestPlaceholders["appLabel"] = "Yggdrasil Dev"
        }
        // release: no signingConfig here; each flavor brings its own (above).
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}

