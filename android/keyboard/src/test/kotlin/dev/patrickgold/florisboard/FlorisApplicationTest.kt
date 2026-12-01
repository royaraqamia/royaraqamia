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
}
