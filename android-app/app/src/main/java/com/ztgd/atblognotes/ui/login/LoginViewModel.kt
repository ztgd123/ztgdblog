package com.ztgd.atblognotes.ui.login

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

data class LoginUiState(
    val username: String = "",
    val password: String = "",
    val loading: Boolean = false,
    val error: String = ""
)

class LoginViewModel : ViewModel() {

    private val _uiState = MutableStateFlow(LoginUiState())
    val uiState: StateFlow<LoginUiState> = _uiState.asStateFlow()

    fun onUsernameChange(value: String) {
        _uiState.value = _uiState.value.copy(username = value, error = "")
    }

    fun onPasswordChange(value: String) {
        _uiState.value = _uiState.value.copy(password = value, error = "")
    }

    fun submit(onSuccess: () -> Unit) {
        val state = _uiState.value
        if (state.username.isBlank()) {
            _uiState.value = state.copy(error = AtBlogApp.appContext().getString(R.string.error_username_required))
            return
        }
        if (state.password.isBlank()) {
            _uiState.value = state.copy(error = AtBlogApp.appContext().getString(R.string.error_password_required))
            return
        }
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(loading = true, error = "")
            try {
                ServiceLocator.authRepository.login(state.username, state.password)
                onSuccess()
            } catch (e: ApiException) {
                // 账号密码错误用服务端 message（ApiException.Business 已保留）；不暴露堆栈。
                _uiState.value = _uiState.value.copy(error = e.message ?: "")
            } catch (e: Exception) {
                _uiState.value = _uiState.value.copy(
                    error = AtBlogApp.appContext().getString(R.string.error_network)
                )
            } finally {
                _uiState.value = _uiState.value.copy(loading = false)
            }
        }
    }
}
