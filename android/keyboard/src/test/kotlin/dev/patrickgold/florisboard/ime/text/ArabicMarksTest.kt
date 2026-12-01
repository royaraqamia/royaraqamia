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

package dev.patrickgold.florisboard.ime.text

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ArabicMarksTest {

    @Test
    fun `the tashkeel door carries the full pack`() {
        assertEquals(8, ArabicMarks.TASHKEEL_ROW.size)
        assertEquals(6, ArabicMarks.EXTENDED.size)
        assertEquals(14, ArabicMarks.ALL.size)
        assertEquals(14, ArabicMarks.ALL.toSet().size)
    }

    @Test
    fun `every row mark combines with the letter before it`() {
        for (mark in ArabicMarks.TASHKEEL_ROW) {
            assertTrue("$mark must combine", ArabicMarks.isCombiningMark(mark))
        }
    }

    @Test
    fun `the extended set combines except for tatweel`() {
        for (mark in ArabicMarks.EXTENDED) {
            if (mark == '\u0640') {
                assertFalse("tatweel is a joiner, not a combining mark", ArabicMarks.isCombiningMark(mark))
                assertTrue(ArabicMarks.isAttachedToPrevious(mark))
            } else {
                assertTrue("$mark must combine", ArabicMarks.isCombiningMark(mark))
                assertTrue(ArabicMarks.isAttachedToPrevious(mark))
            }
        }
    }

    @Test
    fun `letters digits and punctuation are not marks`() {
        for (char in "كتبابت0123456789،؟!".toList()) {
            assertFalse("$char is a letter or punctuation", ArabicMarks.isAttachedToPrevious(char))
        }
    }

    @Test
    fun `a multi character string never counts as one mark`() {
        assertFalse(ArabicMarks.isCombiningMark("\u064E\u064F"))
        assertFalse(ArabicMarks.isAttachedToPrevious("ك\u064E"))
    }
}
