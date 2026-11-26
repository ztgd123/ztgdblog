package com.ztgd.atblognotes.ui.home

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ztgd.atblognotes.AtBlogApp
import com.ztgd.atblognotes.R
import com.ztgd.atblognotes.di.ServiceLocator
import com.ztgd.atblognotes.domain.model.Note
import com.ztgd.atblognotes.network.ApiException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

data class HomeUiState(
    val notes: List<Note> = emptyList(),
    val loading: Boolean = false,
    val loadingMore: Boolean = false,
    val refreshing: Boolean = false,
    val error: String = "",
    val hasMore: Boolean = true,
    val filter: String = "",
    val page: Int = 1,
    val pages: Int = 1
)

class HomeViewModel : ViewModel() {

    private val _uiState = MutableStateFlow(HomeUiState())
    val uiState: StateFlow<HomeUiState> = _uiState.asStateFlow()

    /** 首次进入：拉第 1 页覆盖。 */
    fun loadFirstPage() {
        load(page = 1, append = false, mode = MODE_LOADING)
    }

    /** 下拉刷新：回到第 1 页。 */
    fun refresh() {
        load(page = 1, append = false, mode = MODE_REFRESHING)
    }

    /** 上拉加载更多：在现有列表后追加。 */
    fun loadMore() {
        val state = _uiState.value
        if (!state.hasMore || state.loadingMore || state.loading) return
        load(page = state.page + 1, append = true, mode = MODE_LOADING_MORE)
    }

    /** 切换「全部 / 只看草稿」后重新拉第 1 页。 */
    fun setFilter(filter: String) {
        if (_uiState.value.filter == filter) return
        _uiState.value = _uiState.value.copy(filter = filter, notes = emptyList(), hasMore = true)
        load(page = 1, append = false, mode = MODE_LOADING)
    }

    fun clearError() {
        _uiState.value = _uiState.value.copy(error = "")
    }

    private fun load(page: Int, append: Boolean, mode: Int) {
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(
                loading = mode == MODE_LOADING,
                loadingMore = mode == MODE_LOADING_MORE,
                refreshing = mode == MODE_REFRESHING,
                error = ""
            )
            try {
                val result = ServiceLocator.noteRepository.listNotes(
                    page = page,
                    pageSize = PAGE_SIZE,
                    status = _uiState.value.filter
                )
                val current = _uiState.value
                _uiState.value = current.copy(
                    notes = if (append) current.notes + result.list else result.list,
                    page = result.page,
                    pages = result.pages,
                    hasMore = result.page < result.pages,
                    loading = false,
                    loadingMore = false,
                    refreshing = false
                )
            } catch (e: ApiException) {
                _uiState.value = _uiState.value.copy(
                    error = e.message ?: AtBlogApp.appContext().getString(R.string.error_network),
                    loading = false,
                    loadingMore = false,
                    refreshing = false
                )
            } catch (e: Exception) {
                _uiState.value = _uiState.value.copy(
                    error = AtBlogApp.appContext().getString(R.string.error_network),
                    loading = false,
                    loadingMore = false,
                    refreshing = false
                )
            }
        }
    }

    companion object {
        private const val PAGE_SIZE = 20
        private const val MODE_LOADING = 1
        private const val MODE_LOADING_MORE = 2
        private const val MODE_REFRESHING = 3
    }
}
