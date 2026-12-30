#! /bin/bash
# GitHub Codespaces runs this script when it sets up a codespace with
# this repository as its dotfiles, so keep all setup here rather than in
# the Makefile.
# https://docs.github.com/en/codespaces/setting-your-user-preferences/personalizing-github-codespaces-for-your-account#dotfiles
set -euo pipefail
IFS=$'\n\t'

setup_codespaces() {
    curl -fsSL https://claude.ai/install.sh | bash
}

link() {
    local src=$1 dest=$2

    if [[ "$(readlink "$dest" || true)" == "$src" ]]; then
        return
    fi

    mkdir -p "$(dirname "$dest")"
    if [[ -e "$dest" || -L "$dest" ]]; then
        mv "$dest" "$dest.bak"
    fi
    ln -s "$src" "$dest"
}

main() {
    local -a files=(zshrc zshenv emacs.d tmux.conf bashrc)
    for file in "${files[@]}"
    do
        link "$PWD/$file" "$HOME/.$file"
    done

    # config/ mirrors ~/.config, so each name is both source and destination.
    local -a config_files=(git/config git/ignore opencode/AGENTS.md opencode/tui.json foot/foot.ini herdr-app/mods/project-picker herdr-app/mods/incoming herdr-app/mods/toolbar herdr-app/layouts/mine.json herdr-app/keys.json)
    for file in "${config_files[@]}"
    do
        link "$PWD/config/$file" "$HOME/.config/$file"
    done

    # At a fixed path, for apps whose PATH lacks this checkout's bin.
    link "$PWD/bin/herdr-project" "$HOME/.local/bin/herdr-project"

    # The session's services and apps find this checkout through $DOTFILES.
    mkdir -p "$HOME/.config/environment.d"
    echo "DOTFILES=$PWD" > "$HOME/.config/environment.d/dotfiles.conf"
    if systemctl --user show-environment >/dev/null 2>&1; then
        systemctl --user set-environment "DOTFILES=$PWD"
    fi

    # Claude and Codex read the same house rules in their own directories.
    link "$PWD/config/opencode/AGENTS.md" "$HOME/.claude/CLAUDE.md"
    link "$PWD/config/opencode/AGENTS.md" "$HOME/.codex/AGENTS.md"

    # Codex and OpenCode read this in projects. Codex looks for it only up to
    # the root of the Git repository it starts in, so it misses this in a
    # worktree or a project with a repository of its own.
    link "$PWD/PROJECT.md" "$HOME/project/AGENTS.md"
    if [[ ! -e "$HOME/project/.git" ]]; then
        git init --quiet "$HOME/project"
    fi
    # Every agent shares one memory in ~/project/_memory. Claude Code honours
    # autoMemoryDirectory in project settings only in a folder the user
    # trusted, and a session started in a project directory may not be, so
    # its own memory path for ~/project links there too. Neither reaches a
    # session started in a worktree, a repository of its own.
    local memory=$HOME/project/_memory settings=$HOME/project/.claude/settings.json
    mkdir -p "$memory" "$(dirname "$settings")"
    if [[ ! -e "$settings" ]]; then
        printf '{\n  "autoMemoryDirectory": "~/project/_memory"\n}\n' >"$settings"
    elif ! grep -q '"autoMemoryDirectory"' "$settings"; then
        echo "install.sh: add \"autoMemoryDirectory\": \"~/project/_memory\" to $settings" >&2
    fi
    # Claude names a project's directory after its path, with every
    # character other than a letter or digit as -.
    local claude_memory
    claude_memory="$HOME/.claude/projects/$(echo "$HOME/project" | sed 's/[^A-Za-z0-9]/-/g')/memory"
    if [[ ! -e "$claude_memory" && ! -L "$claude_memory" ]]; then
        mkdir -p "$(dirname "$claude_memory")"
        ln -s "$memory" "$claude_memory"
    elif [[ "$(readlink "$claude_memory")" != "$memory" ]]; then
        echo "install.sh: move $claude_memory into $memory and link it there (see 2027.md)" >&2
    fi
    "$PWD/install-claude.py"
    if command -v codex >/dev/null; then
        "$PWD/install_codex.py"
    fi

    # pi config is stored in ~/.pi, so mirror the repo's ./pi directory there.
    link "$PWD/pi" "$HOME/.pi"

    # claude/ mirrors ~/.claude. Link the entries inside each directory, not
    # the directories, so ~/.claude/skills can still hold skills from elsewhere.
    git ls-files claude | cut -d/ -f2-3 | sort -u | while IFS= read -r file
    do
        link "$PWD/claude/$file" "$HOME/.claude/$file"
    done

    # Codex reads user skills from ~/.agents/skills.
    git ls-files claude/skills | cut -d/ -f3 | sort -u | while IFS= read -r skill
    do
        link "$PWD/claude/skills/$skill" "$HOME/.agents/skills/$skill"
    done

    if [[ -n "${CODESPACES:-}" ]]; then
        setup_codespaces
    fi
}

main
