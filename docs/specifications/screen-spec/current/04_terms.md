# 04 利用規約・プライバシーポリシー

- **目的・条件**: `/terms` で同意を受け付け、`/setting/legal` で閲覧のみ行う。
- **表示・操作**: 暫定文書の注意、規約、プライバシーポリシー。「私は18歳以上です。」を確認し、読み込み成功後に「同意して続ける」。成功時は起動段階を更新する。
- **状態**: 読み込み中・失敗・再試行、保存中・失敗。同意拒否時、Android は終了操作、iOS/Web は未同意の案内を表示する。
- **未確認**: 正式文書の承認および実機表示。画像の本文はテスト用ダミー。

テスト用ウィジェットプレビュー（実機/実ストア確認ではない）。

![同意](../image/terms_widget_preview.png)
![閲覧専用](../image/legal_read_only_widget_preview.png)
![同意拒否](../image/terms_decline_dialog_widget_preview.png)

実装: `features/terms/presentation/pages/terms_screen.dart`
