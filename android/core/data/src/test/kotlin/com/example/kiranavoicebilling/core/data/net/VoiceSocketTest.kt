package com.example.kiranavoicebilling.core.data.net

import com.example.kiranavoicebilling.core.data.net.protocol.ClientMessage
import com.example.kiranavoicebilling.core.data.net.protocol.ServerMessage
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okio.ByteString
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class VoiceSocketTest {

    private lateinit var server: MockWebServer
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val received = CopyOnWriteArrayList<String>()
    private val serverSideOpen = CountDownLatch(1)
    private val gotStop = CountDownLatch(1)
    @Volatile private var serverSocket: WebSocket? = null

    @Before
    fun setUp() {
        server = MockWebServer()
        server.enqueue(
            MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    serverSocket = webSocket
                    serverSideOpen.countDown()
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    received += "T:" + text
                    if (text.contains("mic_stop")) gotStop.countDown()
                }

                override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
                    received += "B:${bytes.size}:${bytes[0]}"
                }

                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                    webSocket.close(code, reason) // complete the close handshake so shutdown() does not stall
                }
            }),
        )
        server.start()
    }

    @After
    fun tearDown() {
        scope.cancel()
        server.shutdown()
    }

    private fun config(sessionId: String? = null, pinInQuery: Boolean = false) = SocketConfig(
        baseUrl = server.url("/").toString().trimEnd('/'),
        pin = "4821",
        sessionId = sessionId,
        clientInfo = "android/0.1.0(1); proto=1",
        pinInQuery = pinInQuery,
    )

    private fun openSocket(cfg: SocketConfig = config()): VoiceSocket {
        val socket = VoiceSocket(OkHttpClient(), scope)
        socket.connect(cfg)
        runBlocking { withTimeout(5_000) { socket.state.first { it == SocketState.Open } } }
        assertTrue(serverSideOpen.await(5, TimeUnit.SECONDS))
        return socket
    }

    @Test
    fun framesArriveInSendOrder_preRollThenAudioThenStop() {
        val socket = openSocket()
        assertTrue(socket.send(ClientMessage.MicStart))
        assertTrue(socket.sendAudio(ByteArray(3200) { 1 })) // pre-roll
        assertTrue(socket.sendAudio(ByteArray(3200) { 2 })) // live audio
        assertTrue(socket.sendAudio(ByteArray(3200) { 3 })) // release tail
        assertTrue(socket.send(ClientMessage.MicStop(audioMsSent = 400, prerollMs = 300)))

        assertTrue("server never saw mic_stop", gotStop.await(5, TimeUnit.SECONDS))
        assertEquals(5, received.size)
        assertTrue(received[0].contains("mic_start"))
        assertEquals("B:3200:1", received[1])
        assertEquals("B:3200:2", received[2])
        assertEquals("B:3200:3", received[3])
        assertTrue(received[4].contains("mic_stop"))
        assertTrue(received[4].contains("\"audioMsSent\":400"))
        socket.close()
    }

    @Test
    fun orderIsPreservedUnderManySmallFrames() {
        val socket = openSocket()
        socket.send(ClientMessage.MicStart)
        repeat(200) { i -> socket.sendAudio(byteArrayOf((i % 120).toByte(), 0)) }
        socket.send(ClientMessage.MicStop(0, 0))
        assertTrue(gotStop.await(10, TimeUnit.SECONDS))
        assertEquals(202, received.size)
        for (i in 0 until 200) assertEquals("B:2:${i % 120}", received[i + 1])
        socket.close()
    }

    @Test
    fun upgradeRequestCarriesPinHeaderAndClientInfoButNotPinInQuery() {
        val socket = openSocket(config(sessionId = "sess-9"))
        val req = server.takeRequest(5, TimeUnit.SECONDS)!!
        assertEquals("4821", req.getHeader("x-shop-pin"))
        assertEquals("android/0.1.0(1); proto=1", req.getHeader("X-Client"))
        assertEquals("/ws/live?sessionId=sess-9", req.path)
        socket.close()
    }

    @Test
    fun pinInQueryIsOptIn() {
        val req = VoiceSocket.buildRequest(config(sessionId = "s1", pinInQuery = true))
        assertEquals("4821", req.url.queryParameter("pin"))
        val noQuery = VoiceSocket.buildRequest(config())
        assertNull(noQuery.url.queryParameter("pin"))
        assertNull(noQuery.url.queryParameter("sessionId"))
    }

    @Test
    fun incomingMessagesAreDecoded() {
        val socket = openSocket()
        serverSocket!!.send("""{"type":"connection_ack","session":{"sessionId":"a","customerNumber":4},"geminiConfigured":true,"protocolVersion":1}""")
        val msg = runBlocking { withTimeout(5_000) { socket.incoming.first() } }
        assertTrue(msg is ServerMessage.ConnectionAck)
        assertEquals(4, (msg as ServerMessage.ConnectionAck).session?.customerNumber)
        socket.close()
    }

    @Test
    fun sendsAreRefusedUnlessOpen() {
        val socket = VoiceSocket(OkHttpClient(), scope)
        assertFalse(socket.send(ClientMessage.Ping))
        assertFalse(socket.sendAudio(ByteArray(10)))
        assertEquals(SocketState.Idle, socket.state.value)
    }

    @Test
    fun serverCloseMovesStateToClosedAndEndsIncomingFlow() {
        val socket = openSocket()
        serverSocket!!.close(1001, "going away")
        val closed = runBlocking {
            withTimeout(5_000) { socket.state.first { it is SocketState.Closed } }
        } as SocketState.Closed
        assertEquals(1001, closed.code)
        assertFalse(socket.isOpen)
        assertFalse(socket.send(ClientMessage.Ping))
    }
}
