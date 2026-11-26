package com.ztgd.atblognotes.domain.model

data class User(val id: Long, val username: String)

data class LoginResult(val user: User)
