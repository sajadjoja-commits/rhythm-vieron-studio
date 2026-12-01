import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

/**
 * Version code/name are derived from src/build_info.json so the APK always
 * matches the bundled web build. Falls back to safe defaults when the file is
 * missing (e.g. a fresh clone before the first web build).
 */
fun buildInfoValue(field: String, fallback: Int): Int {
    val file = rootProject.projectDir.parentFile?.resolve("src/build_info.json") ?: return fallback
    if (!file.exists()) return fallback
    return try {
        val match = Regex("\"$field\"\\s*:\\s*\"?(\\d+)\"?").find(file.readText())
        match?.groupValues?.get(1)?.toIntOrNull() ?: fallback
    } catch (e: Exception) {
        fallback
    }
}

val keystorePropertiesFile = rootProject.file("keystore.properties")
val hasKeystoreFile = keystorePropertiesFile.exists()

val envKeystorePath = System.getenv("VIREON_KEYSTORE_PATH")
val hasEnvKeystore = !envKeystorePath.isNullOrBlank()

android {
    namespace = "com.vireon.ai"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.vireon.ai"
        minSdk = 24
        targetSdk = 34
        versionCode = buildInfoValue("build", 1).coerceAtLeast(1)
        versionName = "1.0.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        resValue("string", "vireon_build_number", buildInfoValue("build", 1).toString())
    }

    signingConfigs {
        if (hasKeystoreFile) {
            create("release") {
                val props = Properties()
                keystorePropertiesFile.inputStream().use { props.load(it) }
                storeFile = file(props.getProperty("storeFile"))
                storePassword = props.getProperty("storePassword")
                keyAlias = props.getProperty("keyAlias")
                keyPassword = props.getProperty("keyPassword")
            }
        } else if (hasEnvKeystore) {
            create("release") {
                storeFile = file(envKeystorePath!!)
                storePassword = System.getenv("VIREON_KEYSTORE_PASSWORD") ?: ""
                keyAlias = System.getenv("VIREON_KEY_ALIAS") ?: ""
                keyPassword = System.getenv("VIREON_KEY_PASSWORD") ?: ""
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isShrinkResources = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            if (hasKeystoreFile || hasEnvKeystore) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
        debug {
            isDebuggable = true
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        viewBinding = true
        buildConfig = true
    }

    androidResources {
        // Bundled AI models / wasm must stay uncompressed so mmap and
        // streaming reads work without decompression spikes.
        noCompress += listOf("wasm", "onnx", "task", "tflite", "bin", "mp4", "webm")
    }

    packaging {
        resources {
            excludes += setOf(
                "META-INF/DEPENDENCIES",
                "META-INF/LICENSE",
                "META-INF/LICENSE.txt",
                "META-INF/NOTICE",
                "META-INF/NOTICE.txt"
            )
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.swiperefreshlayout:swiperefreshlayout:1.1.0")
    implementation("androidx.webkit:webkit:1.11.0")

    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.6.1")
}
