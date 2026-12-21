package com.example.kiranavoicebilling.core.data.prefs

import javax.crypto.KeyGenerator
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PinCipherTest {
    private fun freshKey() = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()

    @Test
    fun `encrypt and decrypt round trips PIN with random IV`() {
        val key = freshKey()
        val first = AesGcmCodec.encrypt(key, "4821")
        val second = AesGcmCodec.encrypt(key, "4821")
        assertNotEquals("Each encryption should use a fresh random IV", first, second)
        assertEquals("4821", AesGcmCodec.decrypt(key, first))
        assertEquals("4821", AesGcmCodec.decrypt(key, second))
    }

    @Test
    fun `corrupt ciphertext or wrong key returns null`() {
        val key1 = freshKey()
        val key2 = freshKey()
        val enc = AesGcmCodec.encrypt(key1, "1234")
        assertNull(AesGcmCodec.decrypt(key2, enc))
        assertNull(AesGcmCodec.decrypt(key1, "not-base64!!!"))
        assertNull(AesGcmCodec.decrypt(key1, "AAAA"))
    }
}
