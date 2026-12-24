plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

// Release base URL = the Cloud Run HTTPS URL, passed with -PKIRANA_BASE_URL=... or set in
// %USERPROFILE%\.gradle\gradle.properties. Never put secrets here (the PIN is typed on the device).
val releaseBaseUrl = providers.gradleProperty("KIRANA_BASE_URL").orElse("https://REPLACE-ME.invalid").get()
val stagingBaseUrl = providers.gradleProperty("KIRANA_STAGING_BASE_URL").orElse("http://127.0.0.1:3000").get()
// Debug talks to `pnpm dev` through `adb reverse tcp:3000 tcp:3000`.
val debugBaseUrl = providers.gradleProperty("KIRANA_DEBUG_BASE_URL").orElse("http://127.0.0.1:3000").get()
val kiranaVersionCode = providers.gradleProperty("KIRANA_VERSION_CODE").get().toInt()

// Release signing credentials read from user-level %USERPROFILE%\.gradle\gradle.properties (Q6.1).
// Never commit keystore paths or passwords. Missing values leave release unsigned with a warning.
val keystorePath = providers.gradleProperty("KIRANA_KEYSTORE_PATH").orNull
    ?: providers.gradleProperty("KIRANA_STORE_FILE").orNull
val keystorePassword = providers.gradleProperty("KIRANA_KEYSTORE_PASSWORD").orNull
    ?: providers.gradleProperty("KIRANA_STORE_PASSWORD").orNull
val keyAliasProp = providers.gradleProperty("KIRANA_KEY_ALIAS").orNull
val keyPasswordProp = providers.gradleProperty("KIRANA_KEY_PASSWORD").orNull
val hasReleaseSigning = !keystorePath.isNullOrBlank() &&
    !keystorePassword.isNullOrBlank() &&
    !keyAliasProp.isNullOrBlank() &&
    !keyPasswordProp.isNullOrBlank()

if (!hasReleaseSigning) {
    logger.warn("Release signing properties not configured (KIRANA_KEYSTORE_PATH/PASSWORD, KIRANA_KEY_ALIAS, KIRANA_KEY_PASSWORD): release APK will be unsigned.")
}

if (releaseBaseUrl.contains("REPLACE-ME")) {
    logger.warn("KIRANA_BASE_URL is not set: release builds will point at a placeholder host.")
}

android {
    namespace = "com.example.kiranavoicebilling"
    compileSdk {
        version = release(37)
    }

    defaultConfig {
        applicationId = "com.example.kiranavoicebilling"
        minSdk = 26
        targetSdk = 37
        versionCode = kiranaVersionCode
        versionName = "0.1.0"   // 0.<phase>.0

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        manifestPlaceholders["appLabel"] = "Kirana"
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = file(keystorePath!!)
                storePassword = keystorePassword
                keyAlias = keyAliasProp
                keyPassword = keyPasswordProp
            }
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
            manifestPlaceholders["appLabel"] = "Kirana (dev)"
            buildConfigField("String", "BASE_URL", "\"$debugBaseUrl\"")
        }
        create("staging") {
            initWith(getByName("release"))
            applicationIdSuffix = ".staging"
            manifestPlaceholders["appLabel"] = "Kirana (staging)"
            signingConfig = signingConfigs.getByName("debug")
            matchingFallbacks += listOf("release")
            buildConfigField("String", "BASE_URL", "\"$stagingBaseUrl\"")
        }
        release {
            optimization {
                enable = true
            }
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
            buildConfigField("String", "BASE_URL", "\"$releaseBaseUrl\"")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    testOptions {
        unitTests.isReturnDefaultValues = true
        unitTests.isIncludeAndroidResources = true
    }
}

dependencies {
    implementation(project(":core:domain"))
    implementation(project(":core:data"))
    implementation(project(":core:audio"))
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material3.windowsize)
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.okhttp.mockwebserver)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.androidx.room.testing)
    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.androidx.compose.ui.test.junit4)
    androidTestImplementation(libs.androidx.espresso.core)
    androidTestImplementation(libs.androidx.junit)
    debugImplementation(libs.androidx.compose.ui.test.manifest)
    debugImplementation(libs.androidx.compose.ui.tooling)
}
