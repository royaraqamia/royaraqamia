/*
 * Copyright (C) 2026 royaraqamia
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package dev.patrickgold.florisboard

import dev.patrickgold.florisboard.ime.core.SubtypeJsonConfig
import dev.patrickgold.florisboard.ime.core.SubtypeSeed
import org.junit.Assert.assertEquals
import org.junit.Test

class FlorisApplicationTest {

    /**
     * The class must load without the Rust library this fork does not compile.
     *
     * `System.loadLibrary` fails with `UnsatisfiedLinkError`, an `Error`, so a
     * `catch (Exception)` around it lets the static initialiser throw
     * `ExceptionInInitializerError` - and every consumer of this Application, in
     * a unit test or on a device, fails with `NoClassDefFoundError` afterwards.
     */
    @Test
    fun `the Application class initialises without the native library`() {
        Class.forName("dev.patrickgold.florisboard.FlorisApplication")
    }

    @Test
    fun `a fresh install is seeded with English and Arabic`() {
        val subtypes = SubtypeSeed.defaults()
        assertEquals(2, subtypes.size)

        val english = subtypes[0]
        assertEquals("en", english.primaryLocale.language)
        assertEquals("US", english.primaryLocale.country)
        assertEquals("qwerty", english.layoutMap.characters.componentId)

        val arabic = subtypes[1]
        assertEquals("ar", arabic.primaryLocale.language)
        assertEquals("arabic", arabic.layoutMap.characters.componentId)
        assertEquals("western_arabic", arabic.layoutMap.numericRow.componentId)
    }

    @Test
    fun `the seeded languages survive the preference JSON round-trip`() {
        val json = SubtypeJsonConfig.encodeToString(SubtypeSeed.defaults())
        val decoded = SubtypeJsonConfig.decodeFromString<List<dev.patrickgold.florisboard.ime.core.Subtype>>(json)
        assertEquals(SubtypeSeed.defaults(), decoded)
    }
}
