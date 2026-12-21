package com.royaraqamia.app.viewer

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.royaraqamia.app.R

@Composable
internal fun ViewerRemoteDialog(
    onDismiss: () -> Unit,
    onSubmit: (url: String, saveOffline: Boolean) -> Unit,
) {
    var value by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<ViewerRemoteError?>(null) }
    val parsed = remember(value) { ViewerRemote.parseDetailed(value) }
    val valid = parsed is ViewerRemote.ParseResult.Ok

    fun submit(saveOffline: Boolean) {
        val outcome = parsed
        if (outcome is ViewerRemote.ParseResult.Ok) {
            onSubmit(outcome.target.url, saveOffline)
        } else {
            error =
                (outcome as? ViewerRemote.ParseResult.Invalid)?.reason
                    ?: ViewerRemoteError.INVALID
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(vstr(R.string.viewer_remote_title)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = vstr(R.string.viewer_remote_hint),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                OutlinedTextField(
                    value = value,
                    onValueChange = {
                        value = it.take(2048)
                        error = null
                    },
                    label = { Text(vstr(R.string.viewer_remote_url)) },
                    singleLine = true,
                    keyboardOptions =
                        KeyboardOptions(
                            keyboardType = KeyboardType.Uri,
                            imeAction = ImeAction.Done,
                        ),
                    keyboardActions = KeyboardActions(onDone = { submit(false) }),
                    modifier = Modifier.fillMaxWidth(),
                )
                if (value.isNotBlank()) {
                    when (parsed) {
                        is ViewerRemote.ParseResult.Ok ->
                            Text(
                                text = vstr(R.string.viewer_remote_host, parsed.target.host),
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.primary,
                            )
                        is ViewerRemote.ParseResult.Invalid ->
                            Text(
                                text = vstr(viewerRemoteErrorLabel(parsed.reason)),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.error,
                            )
                    }
                }
                if (error != null) {
                    Text(
                        text = vstr(viewerRemoteErrorLabel(error ?: ViewerRemoteError.INVALID)),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                    )
                }
                Text(
                    text = vstr(R.string.viewer_remote_offline_hint),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                OutlinedButton(
                    onClick = { submit(true) },
                    enabled = valid,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(vstr(R.string.viewer_remote_save_offline))
                }
            }
        },
        confirmButton = {
            TextButton(onClick = { submit(false) }, enabled = valid) {
                Text(vstr(R.string.viewer_remote_open))
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(vstr(R.string.viewer_cancel)) }
        },
    )
}
