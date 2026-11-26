package com.ztgd.atblognotes.ui.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ztgd.atblognotes.AtBlogApp
import com.ztgd.atblognotes.R
import com.ztgd.atblognotes.di.ServiceLocator
import com.ztgd.atblognotes.network.ApiException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

data class SettingsUiState(
    val baseUrlInput: String = "",
    val saving: Boolean = false,
    val message: String = "",
    val isError: Boolean = false
)

class SettingsViewModel : ViewModel() {

    private val _uiState = MutableStateFlow(
        SettingsUiState(baseUrlInput = ServiceLocator.settingsRepository.baseUrl())
    )
    val uiState: StateFlow<SettingsUiState> = _uiState.asStateFlow()

    fun onBaseUrlChange(value: String) {
        _uiState.value = _uiState.value.copy(baseUrlInput = value, message = "", isError = false)
    }

    /**
     * 保存 Base URL 并测试连接。
     * onDone(needLogin) 由导航层决定跳登录还是回列表；换域名会清登录态，故需重新登录。
     */
    fun saveAndTest(onDone: (needLogin: Boolean) -> Unit) {
        val input = _uiState.value.baseUrlInput
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(saving = true, message = "", isError = false)
            try {
                // 非法地址在此抛 InvalidBaseUrl，绝不发起任何请求。
                ServiceLocator.settingsRepository.saveBaseUrl(input)
                val connected = ServiceLocator.authRepository.testConnection()
                if (connected) {
                    _uiState.value = _uiState.value.copy(
                        saving = false,
                        message = AtBlogApp.appContext().getString(R.string.label_connection_ok),
                        isError = false
                    )
                    onDone(!ServiceLocator.settingsRepository.isLoggedIn())
                } else {
                    _uiState.value = _uiState.value.copy(
                        saving = false,
                        message = AtBlogApp.appContext().getString(
                            R.string.label_connection_failed,
                            AtBlogApp.appContext().getString(R.string.error_network)
                        ),
                        isError = true
                    )
                }
            } catch (e: ApiException) {
                _uiState.value = _uiState.value.copy(
                    saving = false,
                    message = AtBlogApp.appContext().getString(
                        R.string.label_connection_failed,
                        e.message ?: ""
                    ),
                    isError = true
                )
            } catch (e: Exception) {
                _uiState.value = _uiState.value.copy(
                    saving = false,
                    message = AtBlogApp.appContext().getString(R.string.error_network),
                    isError = true
                )
            }
        }
    }

    fun logout() {
        ServiceLocator.authRepository.logout()
    }

    fun currentUsername(): String =
        ServiceLocator.settingsRepository.currentUser()?.username
            ?: AtBlogApp.appContext().getString(R.string.label_not_logged_in)
}
