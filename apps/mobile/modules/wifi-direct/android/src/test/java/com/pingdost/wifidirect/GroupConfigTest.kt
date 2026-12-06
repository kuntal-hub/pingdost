package com.pingdost.wifidirect

import java.util.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class GroupConfigTest {
  @Test
  fun namesFollowTheDirectRuleAndFitAnSsid() {
    val random = Random(1)
    repeat(200) {
      val name = GroupConfig.networkName(random)
      assertTrue(name, name.startsWith("DIRECT-PD-"))
      assertEquals(16, name.length)
      assertTrue(name, GroupConfig.isValidName(name))
    }
    assertNotEquals(GroupConfig.networkName(), GroupConfig.networkName())
  }

  @Test
  fun passphrasesAreSixteenPrintableCharacters() {
    val random = Random(2)
    repeat(200) {
      val passphrase = GroupConfig.passphrase(random)
      assertEquals(16, passphrase.length)
      assertTrue(GroupConfig.isValidPassphrase(passphrase))
    }
  }

  @Test
  fun rejectsWhatTheBuilderWouldRefuse() {
    assertFalse(GroupConfig.isValidName("PD-group"))
    assertFalse(GroupConfig.isValidName("DIRECT-"))
    assertFalse(GroupConfig.isValidName("DIRECT-P"))
    assertFalse(GroupConfig.isValidName("DIRECT-PD-" + "x".repeat(30)))
    assertFalse(GroupConfig.isValidPassphrase("short"))
    assertFalse(GroupConfig.isValidPassphrase("x".repeat(64)))
    assertFalse(GroupConfig.isValidPassphrase("passwörd123"))
  }

  @Test
  fun choosesThePermissionByAndroidVersion() {
    assertFalse(GroupConfig.supported(28))
    assertTrue(GroupConfig.supported(29))
    assertEquals(listOf("android.permission.ACCESS_FINE_LOCATION"), GroupConfig.permissionsFor(29))
    assertEquals(listOf("android.permission.ACCESS_FINE_LOCATION"), GroupConfig.permissionsFor(32))
    assertEquals(listOf("android.permission.NEARBY_WIFI_DEVICES"), GroupConfig.permissionsFor(33))
    assertEquals(listOf("android.permission.NEARBY_WIFI_DEVICES"), GroupConfig.permissionsFor(36))
  }
}
