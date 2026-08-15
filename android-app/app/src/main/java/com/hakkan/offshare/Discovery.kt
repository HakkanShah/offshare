package com.hakkan.offshare

import android.content.Context
import android.net.wifi.WifiManager
import android.os.Handler
import android.os.Looper
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.util.concurrent.ConcurrentHashMap

/**
 * Zero-config LAN discovery over UDP broadcast. Hosts announce themselves; the
 * Join screen listens and shows a live "Nearby devices" list — no IP/QR needed.
 * Same protocol as the desktop server (port 53318, {"t":"offshare",...}).
 */
object Discovery {
    private const val PORT = 53318
    val ID: String = java.util.UUID.randomUUID().toString()

    data class Dev(val ip: String, val name: String, val port: Int, val id: String)

    @Volatile private var listening = false
    @Volatile private var announcing = false
    private var listenSock: DatagramSocket? = null
    private var announceSock: DatagramSocket? = null
    private var lock: WifiManager.MulticastLock? = null
    private val found = ConcurrentHashMap<String, Pair<Dev, Long>>()
    private val main = Handler(Looper.getMainLooper())

    fun startListening(ctx: Context, onUpdate: (List<Dev>) -> Unit) {
        if (listening) return
        listening = true
        try {
            val wifi = ctx.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
            lock = wifi.createMulticastLock("offshare-disc").apply { setReferenceCounted(false); acquire() }
        } catch (_: Exception) {}
        Thread {
            try {
                val s = DatagramSocket(null).apply {
                    reuseAddress = true
                    broadcast = true
                    bind(InetSocketAddress(PORT))
                    soTimeout = 1000
                }
                listenSock = s
                val buf = ByteArray(2048)
                while (listening) {
                    try {
                        val pkt = DatagramPacket(buf, buf.size)
                        s.receive(pkt)
                        val j = JSONObject(String(pkt.data, 0, pkt.length))
                        if (j.optString("t") == "offshare" && j.optString("id") != ID) {
                            val ip = pkt.address.hostAddress ?: continue
                            found[ip] = Dev(ip, j.optString("name", "Device"), j.optInt("port", 3000), j.optString("id")) to System.currentTimeMillis()
                            emit(onUpdate)
                        }
                    } catch (_: java.net.SocketTimeoutException) {
                        emit(onUpdate) // periodic prune even with no packets
                    } catch (_: Exception) {}
                }
            } catch (_: Exception) {}
        }.start()
    }

    private fun emit(onUpdate: (List<Dev>) -> Unit) {
        val now = System.currentTimeMillis()
        found.entries.removeAll { now - it.value.second > 8000 }
        val list = found.values.map { it.first }.sortedBy { it.name }
        main.post { onUpdate(list) }
    }

    fun stopListening() {
        listening = false
        try { listenSock?.close() } catch (_: Exception) {}
        try { lock?.release() } catch (_: Exception) {}
        lock = null
        found.clear()
    }

    /** Called while hosting so other devices can discover this one. */
    fun startAnnouncing(name: String, port: Int) {
        if (announcing) return
        announcing = true
        Thread {
            try {
                val s = DatagramSocket().apply { broadcast = true }
                announceSock = s
                val payload = JSONObject().put("t", "offshare").put("id", ID)
                    .put("name", name).put("port", port).toString().toByteArray()
                while (announcing) {
                    // Limited broadcast PLUS each interface's subnet broadcast — many
                    // hotspots/routers drop 255.255.255.255 but pass the subnet one.
                    for (addr in broadcastAddrs()) {
                        try { s.send(DatagramPacket(payload, payload.size, addr, PORT)) } catch (_: Exception) {}
                    }
                    Thread.sleep(2500)
                }
            } catch (_: Exception) {}
        }.start()
    }

    fun stopAnnouncing() {
        announcing = false
        try { announceSock?.close() } catch (_: Exception) {}
    }

    /** Limited broadcast + each interface's subnet-directed broadcast address. */
    private fun broadcastAddrs(): List<InetAddress> {
        val list = mutableListOf<InetAddress>()
        try {
            for (intf in java.net.NetworkInterface.getNetworkInterfaces()) {
                if (!intf.isUp || intf.isLoopback) continue
                for (ia in intf.interfaceAddresses) {
                    ia.broadcast?.let { list.add(it) }
                }
            }
        } catch (_: Exception) {}
        try { list.add(InetAddress.getByName("255.255.255.255")) } catch (_: Exception) {}
        return list
    }
}
