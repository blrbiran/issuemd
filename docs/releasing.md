# 发布

推送 `v*` tag 后，`.github/workflows/release.yml` 跑完整 CI、核对版本、打一次包、用消费者工程验证这个 tgz，然后停下来等人批准；批准后把**同一个文件**发布到 npm。仓库里不存 npm token。

## 一次性配置（2026-12-23 已完成）

- GitHub：Settings → Environments → `npm`。Required reviewers 为 `blrbiran`，不勾 Prevent self-review，不允许管理员绕过；部署来源只允许 tag `v*`。
- npm：包的 Access 页 → Trusted Publisher → GitHub Actions。仓库 `blrbiran/issuemd`，工作流 `release.yml`，环境 `npm`，允许的动作勾选 `npm publish`。

工作流文件名、环境名和 npm 登记必须一致，改一处就要改另一处。npm 要求新登记在 2 天内完成首次成功发布，否则失效，需要重新登记。

## 每次发布

1. 改 `package.json` 与 `package-lock.json` 的版本（`npm version X.Y.Z --no-git-tag-version`）。预发布版写成 `X.Y.Z-rc.N`，进 `next` 标签；正式版进 `latest`。
2. `CHANGELOG.md` 要有 `## X.Y.Z` 小节；正式版的标题不能再写 unreleased 或 draft。
3. 合入并推送 `main`，再打 tag：

   ```bash
   node scripts/release-check.mjs v0.2.0-rc.1   # 本地先核对，打印 next 或 latest
   git tag v0.2.0-rc.1 && git push origin v0.2.0-rc.1
   ```

4. 等 `release` 工作流的 `gates` 和 `pack` 变绿，在该次运行页面点 Review deployments，批准 `npm`。批准即公开，npm 版本号不能重用。要先看包，可从同一页面下载 `package` artifact。
5. 确认：`npm view @blrbiran/issuemd dist-tags`。

在 Actions 页手动运行 `release` 是演练：跑到打包验证为止，不发布。
