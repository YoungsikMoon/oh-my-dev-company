# Oh My Dev Company 快速上手

[所有語言](../README.md) · [English](../../../README.md) · [한국어](../../../README.ko.md)

Oh My Dev Company（OMDC）是適用於 Windows x64 的 AI 開發團隊管理工具。你可以先和 AI 技術主管討論需求，確認工作計畫後再開始執行，並隨時查看開發、交接與獨立審查的進度。

**應用程式介面目前僅支援英文和韓文。** 本指南沿用英文介面的按鈕名稱。

[![英文介面中的訂單管理範例專案、任務清單與對話](../../images/office-en-130.jpg)](../../tour-en.md#workspace)

[查看更多英文介面截圖（v1.3.0）](../../tour-en.md)

**v1.4.0 候選版預覽（尚未發布）**

多位相同角色的 AI 成員可以並行作業，你也能查看每位成員的用量。瀏覽器互動測試會比較操作前後的狀態。CI 結果不明時，會保留待確認狀態。

選擇 **Check test environment** 可查看本機測試環境。如需執行完整的 Vitest 測試套件，每個基準提交只能授權一個可信任的套件，且測試指令碼必須與 `vitest run` 完全一致。不支援任意 Shell 指令。

## 在 Windows 上安裝或更新

**更新前**請先關閉 OMDC。備份 `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data` 裡的資料庫及其相關檔案，並保留需要的工作副本。備份時請排除存放登入憑證的 `codex-home` 資料夾。

1. 從[最新穩定版發布頁面](https://github.com/YoungsikMoon/oh-my-dev-company/releases/latest)下載 Windows x64 的 ZIP 壓縮檔和 `.sha256` 檔案，核對壓縮檔的 SHA-256 雜湊值。
2. 將所有檔案解壓縮到電腦上的新資料夾。應用程式需要 Microsoft Edge WebView2。執行檔未經數位簽署，Windows 可能會顯示警告。
3. 按兩下 `omdc.exe`，首次啟動時選取 **English**。之後可在 **Settings → Language · 한국어** 分別設定介面語言和 AI 回覆語言。

## 先試用範例專案

按一下 **Open sample project**，無須登入就能在另一個視窗中體驗模擬任務。如果已有自己的專案，可在解壓縮後的資料夾執行 `.\omdc.exe --demo`。

- 開啟任務，在 **Workflow** 查看成員之間如何交接工作，以及審查後做了哪些修改。
- **Final report** 會先列出變更、檢查結果與尚存的風險。審查完畢後，按一下 **Mark complete** 結案。

組織圖上的姓名是 AI 成員的別名。你可以在 **Team & roles** 修改別名與職責。這些名稱不代表相關人士參與或推薦本專案。

## 用在自己的專案

1. 回到主視窗。安裝支援的 Microsoft Store 版 Codex，按一下 **Sign in with ChatGPT**，並在瀏覽器完成登入。若要修改程式碼，還需要安裝 Git。
2. 透過 **Add project** 選取本機資料夾，接著按一下 **Enable director chat**，開啟與 AI 技術主管的對話。
3. 在 **New task → Discuss** 說明目標。確認執行計畫及要分享的資料後，按一下 **Start task**。

任務指示和你同意分享的資料會傳送至 OpenAI，可能會使用帳戶的額度。傳送前請移除敏感資訊。開發工作在隔離的 Git 副本中進行，將變更套用到原始儲存庫或推送至 GitHub 都需要你的核准。

在其他工具中完成的工作，可以透過 [**New task → Record external work**](../../tour-en.md#external) 登錄為待審查的任務。OMDC 會分開顯示提交的結果與自身的檢查紀錄，登錄時不會呼叫 AI 或修改原始程式碼。
