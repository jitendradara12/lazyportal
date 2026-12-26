package com.lazyportal.juet

import java.util.function.Consumer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class MountPollerTest {
    private val queue = mutableListOf<Runnable>()
    private val delays = mutableListOf<Long>()
    private lateinit var reply: Consumer<Boolean>
    private var reveals = 0
    private val poller = MountPoller(
        { task, delay -> queue.add(task); delays.add(delay) },
        { queue.remove(it) },
        { reply = it },
        { reveals++ },
    )

    @Test fun signalPreemptsDelayButStillRequiresAConfirmedMount() {
        poller.start()
        queue.removeAt(0).run()
        reply.accept(false)
        poller.start()
        assertEquals(listOf(0L, 120L, 0L), delays)
        assertEquals(1, queue.size)
        queue.removeAt(0).run()
        assertEquals(0, reveals)
        reply.accept(true)
        reply.accept(true)
        assertEquals(1, reveals)
        assertTrue(queue.isEmpty())
    }

    @Test fun navigationInvalidatesOldDocumentCallbacks() {
        poller.start()
        queue.removeAt(0).run()
        val stale = reply
        poller.start()
        stale.accept(true)
        assertEquals(0, reveals)
        queue.removeAt(0).run()
        poller.cancel()
        reply.accept(false)
        assertTrue(queue.isEmpty())
    }

    @Test fun absentSignalKeepsBoundedFallbackForOlderWebBuilds() {
        poller.start()
        repeat(5) {
            queue.removeAt(0).run()
            reply.accept(false)
        }
        assertEquals(listOf(0L, 120L, 300L, 600L, 1000L), delays)
        assertTrue(queue.isEmpty())
        assertEquals(0, reveals)
    }
}
