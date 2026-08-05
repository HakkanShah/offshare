package com.hakkan.offshare

import java.net.Inet4Address
import java.net.NetworkInterface

/** Shared LAN IPv4 detection, used by the host server and the host UI. */
object Net {
    fun lanIp(): String {
        try {
            for (intf in NetworkInterface.getNetworkInterfaces()) {
                if (!intf.isUp || intf.isLoopback) continue
                for (addr in intf.inetAddresses) {
                    if (!addr.isLoopbackAddress && addr is Inet4Address) {
                        val ip = addr.hostAddress ?: continue
                        if (ip.startsWith("192.168.") || ip.startsWith("10.") ||
                            Regex("^172\\.(1[6-9]|2\\d|3[01])\\.").containsMatchIn(ip)) return ip
                    }
                }
            }
            for (intf in NetworkInterface.getNetworkInterfaces())
                for (addr in intf.inetAddresses)
                    if (!addr.isLoopbackAddress && addr is Inet4Address) return addr.hostAddress ?: "127.0.0.1"
        } catch (_: Exception) {}
        return "127.0.0.1"
    }
}
