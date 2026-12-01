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

package dev.patrickgold.florisboard.ime.core

import dev.patrickgold.florisboard.ime.keyboard.extCoreComposer
import dev.patrickgold.florisboard.ime.keyboard.extCoreCurrencySet
import dev.patrickgold.florisboard.ime.keyboard.extCoreLayout
import dev.patrickgold.florisboard.ime.keyboard.extCorePopupMapping
import dev.patrickgold.florisboard.lib.FlorisLocale

/**
 * The two languages this keyboard promises (ADR-0219 decision 4).
 *
 * The upstream preference starts empty and falls back to an en-US subtype, so
 * without a seed the language-switch key never appears and Arabic can only be
 * reached by hand-editing FlorisBoard's own settings. These values mirror the
 * en-US and ar presets in the vendored localization extension. Kept as a pure
 * factory so the JVM tests can assert it without an Android runtime.
 */
object SubtypeSeed {
    fun defaults(): List<Subtype> = listOf(
        Subtype(
            id = 1L,
            primaryLocale = FlorisLocale.from("en", "US"),
            secondaryLocales = emptyList(),
            composer = extCoreComposer("appender"),
            currencySet = extCoreCurrencySet("dollar"),
            popupMapping = extCorePopupMapping("en"),
            layoutMap = SubtypeLayoutMap(characters = extCoreLayout("qwerty")),
        ),
        Subtype(
            id = 2L,
            primaryLocale = FlorisLocale.from("ar"),
            secondaryLocales = emptyList(),
            composer = extCoreComposer("appender"),
            currencySet = extCoreCurrencySet("rial"),
            popupMapping = extCorePopupMapping("ar"),
            layoutMap = SubtypeLayoutMap(
                characters = extCoreLayout("arabic"),
                symbols = extCoreLayout("eastern"),
                symbols2 = extCoreLayout("eastern"),
                numericRow = extCoreLayout("western_arabic"),
            ),
        ),
    )
}
