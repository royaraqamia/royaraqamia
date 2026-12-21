package com.royaraqamia.app.viewer

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import com.royaraqamia.app.R
import kotlinx.coroutines.launch

@Composable
internal fun ViewerApkPage(
    file: ViewerFile,
    preparation: ApkPreparation?,
    language: ResolvedViewerLanguage,
    onRetry: () -> Unit,
    onInstall: suspend (ViewerFile) -> ApkInstallOutcome,
    onOpenInstallSettings: () -> Unit,
    onNotice: (String) -> Unit,
) {
    if (preparation == null) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator()
        }
        return
    }
    val entry = preparation.entryFor(file.uri)
    if (entry !is ApkEntry.Ready) {
        ApkFailureView((entry as? ApkEntry.Failed)?.failure ?: ApkFailure.NOT_APK, onRetry)
        return
    }
    val splitSet = preparation.splitSetFor(file.uri)
    val primary = splitSet?.base ?: entry.artifact
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var confirming by remember(file.uri) { mutableStateOf(false) }
    var permissionDialog by remember(file.uri) { mutableStateOf(false) }
    var installing by remember(file.uri) { mutableStateOf(false) }

    fun launchInstall() {
        if (installing) return
        installing = true
        scope.launch {
            val outcome =
                try {
                    onInstall(file)
                } catch (_: Exception) {
                    ApkInstallOutcome.FAILED
                }
            installing = false
            when (outcome) {
                ApkInstallOutcome.STARTED -> Unit
                ApkInstallOutcome.NEEDS_PERMISSION -> permissionDialog = true
                ApkInstallOutcome.CHANGED ->
                    onNotice(context.getString(R.string.viewer_apk_changed))
                ApkInstallOutcome.FAILED ->
                    onNotice(context.getString(R.string.viewer_apk_install_failed))
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        ApkHeader(primary, splitSet?.let { vstr(R.string.viewer_apk_split_badge) })
        if (primary.debuggable) DebugNotice()
        Button(
            onClick = { confirming = true },
            enabled = !installing,
            modifier = Modifier.fillMaxWidth(),
        ) {
            if (installing) {
                CircularProgressIndicator(
                    modifier = Modifier.size(18.dp),
                    strokeWidth = 2.dp,
                    color = MaterialTheme.colorScheme.onPrimary,
                )
                Spacer(Modifier.width(8.dp))
            }
            Text(
                vstr(
                    if (installing) R.string.viewer_apk_preparing else R.string.viewer_apk_install
                )
            )
        }
        Text(
            text = vstr(R.string.viewer_apk_install_hint),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (splitSet != null) {
            SplitSetSections(splitSet, language)
        } else {
            ArtifactSections(primary, language)
        }
    }

    if (confirming) {
        InstallConfirmDialog(
            primary = primary,
            splitSet = splitSet,
            installing = installing,
            onConfirm = {
                confirming = false
                launchInstall()
            },
            onDismiss = { confirming = false },
        )
    }
    if (permissionDialog) {
        AlertDialog(
            onDismissRequest = { permissionDialog = false },
            title = { Text(vstr(R.string.viewer_apk_permission_title)) },
            text = { Text(vstr(R.string.viewer_apk_permission_body)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        permissionDialog = false
                        onOpenInstallSettings()
                    }
                ) {
                    Text(vstr(R.string.viewer_apk_permission_settings))
                }
            },
            dismissButton = {
                TextButton(onClick = { permissionDialog = false }) {
                    Text(vstr(R.string.viewer_apk_install_not_now))
                }
            },
        )
    }
}

@Composable
private fun ApkFailureView(failure: ApkFailure, onRetry: () -> Unit) {
    Column(
        modifier = Modifier.fillMaxSize().padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text(
            text = vstr(R.string.viewer_apk_error_title),
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.onBackground,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(6.dp))
        Text(
            text = vstr(apkFailureLabel(failure)),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(16.dp))
        Button(onClick = onRetry) { Text(vstr(R.string.viewer_retry)) }
    }
}

@Composable
private fun DebugNotice() {
    Surface(
        color = MaterialTheme.colorScheme.errorContainer,
        contentColor = MaterialTheme.colorScheme.onErrorContainer,
        shape = MaterialTheme.shapes.medium,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Text(
            text = vstr(R.string.viewer_apk_debug_notice),
            style = MaterialTheme.typography.bodySmall,
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
        )
    }
}

@Composable
private fun ApkHeader(artifact: ApkArtifact, badge: String?) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        ApkIcon(artifact.icon)
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text(
                text = artifact.label ?: artifact.packageName,
                style = MaterialTheme.typography.titleLarge,
                color = MaterialTheme.colorScheme.onBackground,
            )
            Text(
                text = artifact.packageName,
                style = MaterialTheme.typography.bodySmall.copy(
                    fontFamily = FontFamily.Monospace,
                    textDirection = TextDirection.Ltr,
                ),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (badge != null) {
                Text(
                    text = badge,
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.primary,
                )
            }
        }
    }
}

@Composable
private fun ApkIcon(bitmap: Bitmap?) {
    if (bitmap != null) {
        Image(
            bitmap = bitmap.asImageBitmap(),
            contentDescription = null,
            contentScale = ContentScale.Fit,
            modifier = Modifier.size(64.dp).clip(RoundedCornerShape(14.dp)),
        )
    } else {
        Surface(
            shape = RoundedCornerShape(14.dp),
            color = MaterialTheme.colorScheme.primaryContainer,
            contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
            modifier = Modifier.size(64.dp),
        ) {
            Box(contentAlignment = Alignment.Center) {
                Text(
                    text = vstr(R.string.viewer_apk_icon_fallback),
                    style = MaterialTheme.typography.titleMedium,
                )
            }
        }
    }
}

@Composable
private fun InstallConfirmDialog(
    primary: ApkArtifact,
    splitSet: ApkSplitSet?,
    installing: Boolean,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = { if (!installing) onDismiss() },
        title = { Text(vstr(R.string.viewer_apk_install_title)) },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    text = vstr(R.string.viewer_apk_install_confirm),
                    style = MaterialTheme.typography.bodyMedium,
                )
                ApkInfoRow(vstr(R.string.viewer_apk_section_package), primary.packageName)
                primary.versionName?.let {
                    ApkInfoRow(vstr(R.string.viewer_apk_version_name), it)
                }
                ApkInfoRow(vstr(R.string.viewer_apk_version_code), primary.versionCode.toString())
                if (splitSet != null) {
                    Text(
                        text = vstr(R.string.viewer_apk_split_badge),
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.primary,
                    )
                }
                ApkInfoRow(vstr(R.string.viewer_apk_sha256), primary.sha256, mono = true)
                primary.signers.firstOrNull()?.let { signer ->
                    ApkInfoRow(vstr(R.string.viewer_apk_cert_sha256), signer.sha256, mono = true)
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onConfirm, enabled = !installing) {
                Text(vstr(R.string.viewer_apk_install))
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !installing) {
                Text(vstr(R.string.viewer_cancel))
            }
        },
    )
}

@Composable
private fun ArtifactSections(artifact: ApkArtifact, language: ResolvedViewerLanguage) {
    PackageSection(artifact)
    Section(vstr(R.string.viewer_apk_section_sizes)) {
        ApkInfoRow(
            vstr(R.string.viewer_apk_archive_size),
            apkSize(artifact.archiveBytes, language),
        )
        artifact.unpackedBytes?.let {
            ApkInfoRow(vstr(R.string.viewer_apk_unpacked_size), apkSize(it, language))
        }
    }
    Section(vstr(R.string.viewer_apk_section_hashes)) {
        ApkInfoRow(vstr(R.string.viewer_apk_sha256), artifact.sha256, mono = true)
    }
    SignersSection(artifact.signers)
    PermissionsSection(artifact.permissions)
    ComponentsSection(artifact.componentCounts, artifact.components, artifact.componentsTruncated)
}

@Composable
private fun SplitSetSections(splitSet: ApkSplitSet, language: ResolvedViewerLanguage) {
    val base = splitSet.base
    PackageSection(base)
    Section(vstr(R.string.viewer_apk_section_sizes)) {
        ApkInfoRow(
            vstr(R.string.viewer_apk_total_size),
            apkSize(splitSet.totalArchiveBytes, language),
        )
        splitSet.totalUnpackedBytes?.let {
            ApkInfoRow(vstr(R.string.viewer_apk_total_unpacked_size), apkSize(it, language))
        }
    }
    Section(vstr(R.string.viewer_apk_section_splits)) {
        splitSet.artifacts.forEach { artifact ->
            Column(
                modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(
                    text = artifact.splitName ?: vstr(R.string.viewer_apk_base_part),
                    style = MaterialTheme.typography.titleSmall,
                    color = MaterialTheme.colorScheme.primary,
                )
                Text(
                    text = artifact.displayName,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                ApkInfoRow(
                    vstr(R.string.viewer_apk_archive_size),
                    apkSize(artifact.archiveBytes, language),
                )
                ApkInfoRow(vstr(R.string.viewer_apk_sha256), artifact.sha256, mono = true)
            }
        }
    }
    SignersSection(splitSet.signers)
    PermissionsSection(splitSet.permissions)
    ComponentsSection(
        splitSet.componentCounts,
        splitSet.components,
        splitSet.componentsTruncated,
    )
}

@Composable
private fun PackageSection(artifact: ApkArtifact) {
    Section(vstr(R.string.viewer_apk_section_package)) {
        ApkInfoRow(vstr(R.string.viewer_apk_section_package), artifact.packageName)
        ApkInfoRow(vstr(R.string.viewer_apk_version_name), artifact.versionName ?: "-")
        ApkInfoRow(vstr(R.string.viewer_apk_version_code), artifact.versionCode.toString())
        ApkInfoRow(vstr(R.string.viewer_apk_min_sdk), artifact.minSdk.toString())
        ApkInfoRow(vstr(R.string.viewer_apk_target_sdk), artifact.targetSdk.toString())
    }
}

@Composable
private fun SignersSection(signers: List<ApkSigner>) {
    if (signers.isEmpty()) return
    Section(vstr(R.string.viewer_apk_section_certificates)) {
        signers.forEachIndexed { index, signer ->
            if (signers.size > 1) {
                Text(
                    text = vstr(R.string.viewer_apk_certificate, (index + 1).toString()),
                    style = MaterialTheme.typography.labelLarge,
                )
            }
            ApkInfoRow(vstr(R.string.viewer_apk_cert_sha256), signer.sha256, mono = true)
            ApkInfoRow(vstr(R.string.viewer_apk_cert_sha1), signer.sha1, mono = true)
        }
    }
}

@Composable
private fun PermissionsSection(permissions: List<String>) {
    Section(vstr(R.string.viewer_apk_section_permissions)) {
        if (permissions.isEmpty()) {
            Text(
                text = vstr(R.string.viewer_apk_permissions_empty),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        } else {
            permissions.forEach { permission ->
                val known = viewerPermissionLabelRes(permission)
                Column(
                    modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Text(
                        text = if (known != null) vstr(known) else permission,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    if (known != null) {
                        SelectionContainer {
                            Text(
                                text = permission,
                                style = MaterialTheme.typography.labelSmall.copy(
                                    fontFamily = FontFamily.Monospace,
                                    textDirection = TextDirection.Ltr,
                                ),
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ComponentsSection(
    counts: ApkComponentCounts,
    components: List<ApkComponent>,
    truncated: Boolean,
) {
    Section(vstr(R.string.viewer_apk_section_components)) {
        Text(
            text = vstr(
                R.string.viewer_apk_components_summary,
                counts.activities.toString(),
                counts.services.toString(),
                counts.receivers.toString(),
                counts.providers.toString(),
            ),
            style = MaterialTheme.typography.bodyMedium,
        )
        components.forEach { component -> ComponentRow(component) }
        if (truncated) {
            Text(
                text = vstr(
                    R.string.viewer_apk_components_truncated,
                    ViewerApk.MAX_COMPONENT_ITEMS.toString(),
                ),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun ComponentRow(component: ApkComponent) {
    val kindRes =
        when (component.kind) {
            ApkComponentKind.ACTIVITY -> R.string.viewer_apk_component_activity
            ApkComponentKind.SERVICE -> R.string.viewer_apk_component_service
            ApkComponentKind.RECEIVER -> R.string.viewer_apk_component_receiver
            ApkComponentKind.PROVIDER -> R.string.viewer_apk_component_provider
        }
    Column(
        modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                text = vstr(kindRes),
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            if (component.exported) {
                Text(
                    text = vstr(R.string.viewer_apk_component_exported),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.tertiary,
                )
            }
        }
        SelectionContainer {
            Text(
                text = component.name,
                style = MaterialTheme.typography.labelSmall.copy(
                    fontFamily = FontFamily.Monospace,
                    textDirection = TextDirection.Ltr,
                ),
            )
        }
    }
}

@Composable
private fun Section(
    title: String,
    content: @Composable ColumnScope.() -> Unit,
) {
    HorizontalDivider(modifier = Modifier.padding(top = 4.dp))
    Text(
        text = title,
        style = MaterialTheme.typography.titleSmall,
        color = MaterialTheme.colorScheme.primary,
    )
    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp),
        content = content,
    )
}

@Composable
private fun ApkInfoRow(label: String, value: String, mono: Boolean = false) {
    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        SelectionContainer {
            Text(
                text = value,
                style = if (mono) {
                    MaterialTheme.typography.bodySmall.copy(
                        fontFamily = FontFamily.Monospace,
                        textDirection = TextDirection.Ltr,
                    )
                } else {
                    MaterialTheme.typography.bodyMedium
                },
                color = MaterialTheme.colorScheme.onBackground,
            )
        }
    }
}

@Composable
private fun apkSize(bytes: Long, language: ResolvedViewerLanguage): String {
    val context = LocalContext.current
    val (number, unit) = ViewerLocale.byteParts(bytes, language)
    val unitLabel = context.getString(ViewerLocale.sizeUnitLabel(unit))
    return context.getString(R.string.viewer_size_value, number, unitLabel)
}
