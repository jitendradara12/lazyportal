package com.lazyportal.juet

/** Main-thread probes for web builds that may have loaded before the bridge attached. */
internal class MountPoller(
    private val schedule: Schedule,
    private val remove: java.util.function.Consumer<Runnable>,
    private val probe: Probe,
    private val onMounted: Runnable,
) {
    fun interface Schedule {
        fun post(task: Runnable, delayMs: Long)
    }

    fun interface Probe {
        fun check(result: java.util.function.Consumer<Boolean>)
    }

    private var pending: Runnable? = null

    fun cancel() {
        val old = pending ?: return
        pending = null
        remove.accept(old)
    }

    fun start() {
        cancel()
        enqueue(0)
    }

    private fun enqueue(index: Int) {
        val task = object : Runnable {
            override fun run() {
                if (pending !== this) return
                probe.check { mounted ->
                    // A page change or mount signal can supersede an in-flight JS callback.
                    if (pending !== this) return@check
                    pending = null
                    if (mounted) onMounted.run()
                    else if (index < delays.lastIndex) enqueue(index + 1)
                }
            }
        }
        pending = task
        schedule.post(task, delays[index])
    }

    private companion object {
        val delays = longArrayOf(0, 120, 300, 600, 1_000)
    }
}
