# Oh My Dev Company を使い始める

[言語一覧](../README.md) · [English](../../../README.md) · [한국어](../../../README.ko.md)

Oh My Dev Company（OMDC）は、AI 開発チームに仕事を依頼し、結果を確認できる Windows x64 向けのアプリです。やりたいことを AI 技術責任者と相談し、作業案を確認してから実行に移せます。

**アプリの表示言語は英語と韓国語です。** このガイドでは英語のボタン名を使います。

[![サンプルの注文管理プロジェクトでタスクと会話を表示した英語画面](../../images/office-en-130.jpg)](../../tour-en.md#workspace)

[英語版の画面をもっと見る（v1.3.0）](../../tour-en.md)

## Windows で起動する

**更新する場合**は、先に OMDC を終了します。`%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data` にあるデータベースとその関連ファイル、必要な作業コピーをバックアップしてください。認証情報を含む `codex-home` は除外します。

1. [最新の安定版](https://github.com/YoungsikMoon/oh-my-dev-company/releases/latest)から Windows x64 用の ZIP と `.sha256` をダウンロードし、ZIP の SHA-256 が一致することを確認します。
2. ZIP 全体を PC 上の新しいフォルダーに展開します。実行ファイルは未署名のため、Windows が警告を表示することがあります。起動には Microsoft Edge WebView2 が必要です。
3. `omdc.exe` を開き、初回の言語選択で **English** を選びます。あとから **Settings → Language · 한국어** で表示言語と AI の回答言語を個別に設定できます。

## まずはサンプルを試す

**Open sample project** を選ぶと、ログインせずに別ウィンドウでサンプルを開けます。すでにプロジェクトがある場合は、展開先で `.\omdc.exe --demo` を実行します。

- タスクを開き、**Workflow** で担当者間の引き継ぎやレビューの流れを確認します。
- **Final report** では、変更点、検証結果、残っているリスクを最初に確認できます。確認が済んだら **Mark complete** でタスクを完了します。

組織図の名前は AI メンバーの表示名です。**Team & roles** で名前や担当を変更できます。実在の人物の名前を使っていますが、本人の参加や推薦を意味するものではありません。

## 自分のプロジェクトで使う

1. 通常のウィンドウに戻ります。Microsoft Store 版の対応する Codex アプリをインストールし、**Sign in with ChatGPT** からブラウザーでログインします。コードの変更には Git も必要です。
2. **Add project** でローカルフォルダーを選び、**Enable director chat** を有効にします。
3. **New task → Discuss** で目的を伝えます。作業範囲と共有する資料を確認し、**Start task** で開始します。

依頼内容や共有を許可した資料は OpenAI に送信され、アカウントの利用枠を消費する場合があります。送信前に機密情報を取り除いてください。コードの変更は隔離された Git の作業コピーで行い、元のリポジトリへの反映と GitHub へのプッシュには承認が必要です。

別のツールで終えた作業は、[**New task → Record external work**](../../tour-en.md#external) からレビュー待ちのタスクとして登録できます。提出された結果は OMDC の検証結果と区別して表示され、登録時に AI の実行や元のコードの変更は行われません。
