plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.serialization)
}

android {
    namespace = "com.example.kiranavoicebilling.core.data"
    compileSdk {
        version = release(37)
    }

    defaultConfig {
        minSdk = 26
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    testOptions {
        // OkHttp probes android.util.Log on init; return defaults instead of throwing in JVM tests.
        unitTests.isReturnDefaultValues = true
    }
}

dependencies {
    api(project(":core:domain"))
    api(libs.kotlinx.serialization.json)
    api(libs.kotlinx.coroutines.android)
    api(libs.okhttp)
    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.okhttp.mockwebserver)
}

// Shared TS<->Kotlin fixtures live at <repo>/contracts (docs/protocol.md).
val contractsDir = rootProject.projectDir.parentFile.resolve("contracts")

tasks.withType<Test>().configureEach {
    systemProperty("contracts.dir", contractsDir.absolutePath)
    inputs.dir(contractsDir)
}
