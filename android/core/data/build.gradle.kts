plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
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
        unitTests.isIncludeAndroidResources = true
    }
}

dependencies {
    api(project(":core:domain"))
    api(libs.kotlinx.serialization.json)
    api(libs.kotlinx.coroutines.android)
    api(libs.okhttp)
    implementation(libs.androidx.datastore.preferences)
    api(libs.androidx.room.runtime)
    ksp(libs.androidx.room.compiler)
    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.okhttp.mockwebserver)
    testImplementation(libs.androidx.room.testing)
    testImplementation(libs.robolectric)
}

// Room schemas are committed (core/data/schemas/) so migrations can be tested from P5.4.
ksp {
    arg("room.schemaLocation", "$projectDir/schemas")
}

// Shared TS<->Kotlin fixtures live at <repo>/contracts (docs/protocol.md).
val contractsDir = rootProject.projectDir.parentFile.resolve("contracts")

tasks.withType<Test>().configureEach {
    systemProperty("contracts.dir", contractsDir.absolutePath)
    inputs.dir(contractsDir)
}
