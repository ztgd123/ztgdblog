package com.ztgd.atblognotes.ui.navigation

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import com.ztgd.atblognotes.di.ServiceLocator
import com.ztgd.atblognotes.ui.home.HomeScreen
import com.ztgd.atblognotes.ui.login.LoginScreen
import com.ztgd.atblognotes.ui.publish.PublishScreen
import com.ztgd.atblognotes.ui.settings.SettingsScreen

object Routes {
    const val SETTINGS = "settings"
    const val LOGIN = "login"
    const val HOME = "home"
    const val PUBLISH = "publish"
}

/**
 * 单 Activity 的四屏导航 + 401 全局跳转。
 * 401 时不 popUpTo 登录页之前的页面，登录后 popBackStack 即可回到被打断的原操作
 * （列表页或发布页的 ViewModel 因页面仍在回退栈中而存活，输入状态自然保留）。
 */
@Composable
fun AppNavHost() {
    val navController = rememberNavController()
    var start by remember { mutableStateOf("") }

    LaunchedEffect(Unit) {
        start = when {
            ServiceLocator.settingsRepository.baseUrl().isBlank() -> Routes.SETTINGS
            !ServiceLocator.settingsRepository.isLoggedIn() -> Routes.LOGIN
            else -> Routes.HOME
        }
    }

    // 订阅 401 事件：任一后台接口过期都跳登录页，且保留原回退栈。
    LaunchedEffect(Unit) {
        ServiceLocator.apiClient.unauthorizedFlow.collect {
            if (navController.currentBackStackEntry?.destination?.route != Routes.LOGIN) {
                navController.navigate(Routes.LOGIN) { launchSingleTop = true }
            }
        }
    }

    if (start.isBlank()) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator()
        }
        return
    }

    NavHost(navController = navController, startDestination = start) {
        composable(Routes.SETTINGS) {
            SettingsScreen(
                onDone = { needLogin ->
                    if (needLogin) {
                        navController.navigate(Routes.LOGIN) {
                            popUpTo(Routes.SETTINGS) { inclusive = true }
                        }
                    } else if (navController.previousBackStackEntry?.destination?.route == Routes.HOME) {
                        navController.popBackStack()
                    } else {
                        navController.navigate(Routes.HOME) {
                            popUpTo(Routes.SETTINGS) { inclusive = true }
                        }
                    }
                },
                onLogout = {
                    navController.navigate(Routes.LOGIN) {
                        popUpTo(0) { inclusive = true }
                    }
                }
            )
        }

        composable(Routes.LOGIN) {
            // 从登录页「正常启动」进入时 previous 为空；从 401 打断进入时 previous 为原页面。
            val hasInterruptedScreen =
                navController.previousBackStackEntry?.destination?.route != null
            LoginScreen(
                onSuccess = {
                    if (hasInterruptedScreen) {
                        navController.popBackStack()
                    } else {
                        navController.navigate(Routes.HOME) {
                            popUpTo(Routes.LOGIN) { inclusive = true }
                        }
                    }
                }
            )
        }

        composable(Routes.HOME) {
            HomeScreen(
                onOpenPublish = { navController.navigate(Routes.PUBLISH) },
                onOpenSettings = { navController.navigate(Routes.SETTINGS) }
            )
        }

        composable(Routes.PUBLISH) {
            PublishScreen(onBack = { navController.popBackStack() })
        }
    }
}
