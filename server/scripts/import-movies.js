'use strict';

const fs = require('fs').promises;
const path = require('path');
const os = require('os');
const db = require('../db');
const { importLegacy, check } = require('../services/movieStore');

async function run() {
  const dir = path.join(os.homedir(), '.ztgd-movies');
  const file = path.join(dir, 'movies.json');
  check((await fs.lstat(dir)).isDirectory(), '旧版目录无效');
  const stat = await fs.lstat(file);
  check(stat.isFile() && stat.nlink === 1 && stat.size <= 16 * 1024 * 1024, '旧版文件无效');
  const source = await fs.readFile(file);
  const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(source));
  const result = await importLegacy(data);
  console.log(`导入完成：${result.categories} 个分类，${result.items} 条记录，解除 ${result.detached} 个无效或非公开文章关联`);
}

if (require.main === module) {
  run().finally(() => db.pool.end()).catch(err => {
    console.error(err.movieInput ? err.message : `导入失败：${err.code || err.name}`);
    process.exitCode = 1;
  });
}
