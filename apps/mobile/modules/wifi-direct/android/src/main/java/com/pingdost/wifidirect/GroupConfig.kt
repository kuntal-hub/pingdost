package com.pingdost.wifidirect

import java.security.SecureRandom
import java.util.Random

/**
 * The group a sender forms (pure, JVM-tested). `WifiP2pConfig.Builder` wants a network name
 * that begins with "DIRECT-xy" (x, y letters or digits) and an ASCII passphrase of 8 to 63
 * characters; an SSID is at most 32 bytes.
 */
object GroupConfig {
  const val NAME_PREFIX = "DIRECT-PD-"
  const val NAME_RANDOM_CHARS = 6
  const val PASSPHRASE_CHARS = 16

  /** Named groups need `WifiP2pConfig.Builder` (Android 10, API 29). */
  const val MIN_SDK = 29

  // No look-alike characters, in case someone ever reads one aloud.
  private const val ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"

  private val NAME_RULE = Regex("^DIRECT-[A-Za-z0-9]{2}[\\x20-\\x7E]*$")

  fun networkName(random: Random = SecureRandom()): String = NAME_PREFIX + pick(random, NAME_RANDOM_CHARS)

  fun passphrase(random: Random = SecureRandom()): String = pick(random, PASSPHRASE_CHARS)

  fun isValidName(name: String): Boolean = name.length <= 32 && NAME_RULE.matches(name)

  fun isValidPassphrase(passphrase: String): Boolean =
    passphrase.length in 8..63 && passphrase.all { it.code in 0x20..0x7E }

  fun supported(sdk: Int): Boolean = sdk >= MIN_SDK

  /** What `createGroup` and `connect` need at runtime on this Android version. */
  fun permissionsFor(sdk: Int): List<String> =
    if (sdk >= 33) listOf("android.permission.NEARBY_WIFI_DEVICES")
    else listOf("android.permission.ACCESS_FINE_LOCATION")

  private fun pick(random: Random, count: Int): String =
    buildString(count) { repeat(count) { append(ALPHABET[random.nextInt(ALPHABET.length)]) } }
}
