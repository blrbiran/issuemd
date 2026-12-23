# 发布

推送 `v*` tag 后，`.github/workflows/release.yml` 跑完整 CI、核对版本、打一次包、用消费者工程验证这个 tgz，再把**同一个文件**暂存到 npm。CI 没有直接发布的权限；由维护者在 npm 上用 2FA 批准后才公开。仓库里不存 npm token。

## 一次性配置

在工作流进入 `main`、第一个 tag 准备好之后再配：npm 要求新的信任配置在 2 天内完成首次成功发布，否则失效。需要 npm 11.15 以上，本机已登录。

```bash
npm trust github @blrbiran/issuemd --repo blrbiran/issuemd --file release.yml --allow-stage-publish
npm trust list @blrbiran/issuemd
```

不要加 `--allow-publish`：只允许暂存，工作流即使出问题也发不出去。

## 每次发布

1. 改 `package.json` 与 `package-lock.json` 的版本（`npm version X.Y.Z --no-git-tag-version`）。预发布版写成 `X.Y.Z-rc.N`，进 `next` 标签；正式版进 `latest`。
2. `CHANGELOG.md` 要有 `## X.Y.Z` 小节；正式版的标题不能再写 unreleased 或 draft。
3. 合入并推送 `main`，再打 tag：

   ```bash
   node scripts/release-check.mjs v0.2.0-rc.1   # 本地先核对，打印 next 或 latest
   git tag v0.2.0-rc.1 && git push origin v0.2.0-rc.1
   ```

4. `release` 工作流全绿后批准。先下载核对也可以：

   ```bash
   npm stage list @blrbiran/issuemd
   npm stage download STAGE_ID
   npm stage approve STAGE_ID      # 或 reject；都要 2FA
   ```

5. 确认：`npm view @blrbiran/issuemd dist-tags`。

在 Actions 页手动运行 `release` 是演练：跑到打包验证为止，不暂存。
