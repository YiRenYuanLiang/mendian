#!/bin/sh
#
# 元良门店系统 — 安装 git 钩子
#
# 把仓库的 core.hooksPath 指向 scripts/git-hooks，之后每次 commit 自动跑检查并推送。
# 钩子文件本身受版本管理，换电脑或重新克隆后跑一次本脚本即可恢复。
#
# 用法：sh scripts/setup-git-hooks.sh

set -e

repo_root=$(git rev-parse --show-toplevel 2>/dev/null || true)
if [ -z "$repo_root" ]; then
  echo "✗ 当前目录不在 git 仓库里" >&2
  exit 1
fi

hooks_dir="scripts/git-hooks"
if [ ! -d "$repo_root/$hooks_dir" ]; then
  echo "✗ 找不到 $hooks_dir 目录" >&2
  exit 1
fi

cd "$repo_root"

# 钩子是 shell 脚本，必须有可执行权限，且必须是 LF 换行
for f in pre-commit post-commit; do
  if [ ! -f "$hooks_dir/$f" ]; then
    echo "✗ 缺少钩子文件 $hooks_dir/$f" >&2
    exit 1
  fi
  chmod +x "$hooks_dir/$f"
done

# 若历史遗留了 .git/hooks 下的同名自定义钩子，停用掉避免重复执行
for f in pre-commit post-commit; do
  if [ -f ".git/hooks/$f" ] && [ ! -f ".git/hooks/$f.disabled-by-setup" ]; then
    mv ".git/hooks/$f" ".git/hooks/$f.disabled-by-setup"
    echo "  已停用旧钩子 .git/hooks/$f"
  fi
done

git config core.hooksPath "$hooks_dir"

echo "✓ 已启用 git 钩子：$hooks_dir"
echo ""
echo "  pre-commit   提交前跑类型检查与 lint，并拦截 tsconfig.json 的构建副作用改动"
echo "  post-commit  提交成功后自动推送到远端"
echo ""
echo "  跳过检查：git commit --no-verify"
echo "  停用钩子：git config --unset core.hooksPath"
