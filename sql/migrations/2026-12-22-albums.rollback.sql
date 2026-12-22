-- 相册回滚：先删子表再删主表（album_item 有指向 album 的外键）；重复执行安全。
-- 警告：DROP TABLE 不可撤销，执行前请确认不再需要相册数据。

DROP TABLE IF EXISTS album_item;
DROP TABLE IF EXISTS album;
