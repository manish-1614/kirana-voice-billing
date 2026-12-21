plugins {
    alias(libs.plugins.kotlin.jvm)
}

kotlin {
    jvmToolchain(17)
}

dependencies {
    testImplementation(kotlin("test"))
    testImplementation(libs.junit.jupiter)
    testImplementation(libs.kotlinx.serialization.json)
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

val goldenDir = rootProject.projectDir.parentFile.resolve("contracts/golden")

tasks.test {
    useJUnitPlatform()
    systemProperty("golden.dir", goldenDir.absolutePath)
    inputs.dir(goldenDir)
}
