package com.example.kiranavoicebilling

import com.example.kiranavoicebilling.ui.ConnectionProblem
import com.example.kiranavoicebilling.ui.connectionProblem
import com.example.kiranavoicebilling.voice.Connection
import com.example.kiranavoicebilling.voice.VoiceUiState
import org.junit.Assert.assertEquals
import org.junit.Test

class ConnectionProblemTest {
    @Test
    fun picksTheMostUsefulMessage() {
        val connecting = VoiceUiState(connection = Connection.Connecting)
        assertEquals(ConnectionProblem.Connecting, connectionProblem(connecting, hasNetwork = true))
        assertEquals(ConnectionProblem.NoInternet, connectionProblem(connecting, hasNetwork = false))
        // Stays "unreachable" while the next automatic attempt is dialling, so the text does not flicker.
        assertEquals(
            ConnectionProblem.Unreachable,
            connectionProblem(connecting.copy(serverUnreachable = true), hasNetwork = true),
        )
        assertEquals(
            ConnectionProblem.TooManyAttempts,
            connectionProblem(VoiceUiState(connection = Connection.Failed, failureCode = 429), hasNetwork = true),
        )
        assertEquals(
            ConnectionProblem.BadAddress,
            connectionProblem(VoiceUiState(connection = Connection.Failed), hasNetwork = true),
        )
    }
}
