# webner — Claude Code 開発ルール

プロジェクトの要件・依頼元情報は `README.md` を参照すること。

## プロジェクト概要

- webner（葦柏納）商品の **ギャラリーサイト**（EC 風 UI、ただし決済・カート・価格表示なし）＋ **商品管理画面**
- 管理画面では商品の登録・説明文・画像・動画を管理する
- 詳細は `README.md` の「4.2 サイト構成」「4.3 技術構成」を参照

## 開発の進め方

- 変更後は `pnpm typecheck` と `pnpm lint` を通す。画面に触れる変更は dev サーバーを起動して `pnpm e2e`（Playwright スモーク）も通す。`pnpm e2e` は中継用の Worker（`pnpm live:dev`）も起動しておく
- Next.js 16（Cache Components 有効）。この版の作法は `node_modules/next/dist/docs/` を参照する（`AGENTS.md` 参照）。`middleware.ts` ではなく `proxy.ts`
- shadcn/ui は Base UI 版（`@base-ui/react`）。`asChild` ではなく `render` prop、`DropdownMenuLabel` は `DropdownMenuGroup` の中に置く、`Button` を `Link` として描画するときは `nativeButton={false}`
- DB を読む管理ページは `PageSuspense` で包む。クライアントコンポーネントから `db` や `lib/queries` を import しない（`server-only`）
- 管理画面の文言は `lib/i18n/admin.ts` に追加する（繁体字中国語）。画面を増やしたら `lib/management-nav.ts` にナビ項目（パンくずにも使われる）を足す
- 公開サイトの文言は `lib/i18n/public/{de,en,zh-TW,zh-CN}.ts` に 4 言語同時に追加する（型 `PublicDictionary` が揃っていないと型エラーになる）
- 商品の公開状態は `visibility`（draft / hidden / published、`lib/product-visibility.ts`）＋ `publishAt`（予約公開）。公開側の一覧は published かつ時刻到来分のみ、詳細ページは hidden も表示（noindex）。`is_published` は廃止済み
- 商品のプレビューは `/{locale}/preview/<商品 ID>`（app/(site)/[locale]/preview/[id]）。公開サイトのレイアウトで、状態に関係なく（草稿・隱藏・予約前も）保存済みの内容を表示する。管理画面にログインしていなければ not found。キャッシュを通さず `getProductForPreview`（lib/queries/preview.ts）で読み、`await connection()` で毎回リクエスト時に描画する。noindex、閲覧数は数えない、上部に管理画面の言語（繁体字）で状態を説明する帯が出る。商品ページの本体は公開側と共通の `ProductDetail`（components/site/product-detail.tsx）なので、商品ページの見た目を変えるときはここを直す。入口は商品フォームの保存バーと商品一覧の行メニューの「預覽」（`productPreviewPath`、lib/public-url.ts）。未保存の入力中の内容は映らない。zh-TW は公開側で非表示なのでプレビューも他の言語になる
- 商品の分類は `product_categories`（複数、順序あり。先頭が主要分類でパンくず・商品カードに使う）。`products.category_id` は廃止済み。入力 UI は `CategoriesField`（チェックボックスツリー）
- 相關商品は `product_relations`（手動、最大 4、順序あり）。空なら同じ分類を 1 つでも共有する商品から自動。公開側は `getRelatedProducts` が両方を扱う
- 公開側の商品クエリは `productsCacheLife()` で cacheLife を決める（予約中の商品があれば `minutes`、なければ `hours`）。1 つの `use cache` 関数内で cacheLife は 1 回だけ呼ぶ
- `loading.tsx` のある公開ページでは `notFound()` が Suspense 内で起きるため HTTP ステータスは 200 のまま。e2e で存在チェックをするときは本文の内容で判定する
- クライアントからも使う定数（商品ラベル `lib/product-badges.ts`、公開状態 `lib/product-visibility.ts`）は `db/schema` に置かず `lib/` に置き、schema 側がそれを import する（drizzle をクライアントに持ち込まないため）
- 保存先は `STORAGE_DRIVER`（local / s3）。s3 は S3 互換（Neon Object Storage、R2 など）で、設定は `S3_ENDPOINT` `S3_REGION` `S3_BUCKET` `S3_ACCESS_KEY_ID` `S3_SECRET_ACCESS_KEY`（Neon が配る `AWS_ENDPOINT_URL_S3` `AWS_REGION` `AWS_ACCESS_KEY_ID` `AWS_SECRET_ACCESS_KEY` も読む。`S3_BUCKET` は必須）。s3 のときブラウザは署名付き URL でストレージへ直接 PUT する（`/api/upload/sign` → PUT → `/api/upload/complete`。Vercel の約 4.5 MB の受信上限を避けるため）。local は従来どおり `/api/upload` 経由。クライアントは `uploadFile`（lib/upload-client.ts）だけを使う
- 公開側の `next/image` にはストレージの URL をそのまま渡さず `imageSrc(url)`（lib/media-src.ts）を通す。ストレージ上の画像は自サイトの `/media/images/...`（app/media/[...path]/route.ts が中継）として渡る。Vercel の画像最適化は要求を受けた拠点から元画像を取りに行くが、Neon Object Storage は香港・中国本土・マカオ・ロシアからの要求を 403 で拒否し、台湾の閲覧者は香港拠点（hkg1）に繋がるため、直接渡すと未キャッシュの画像が 502 になる（2026-11-29 に Globalping で確認）。動画と商品説明内の画像はストレージ直配信のまま。ストレージの公開 URL は next.config.ts が `NEXT_PUBLIC_STORAGE_BASE` としてビルド時に埋め込む
- 画像はアップロード前にブラウザ側で縮小・再圧縮する（`lib/image-compress.ts`、`uploadFile` から呼ぶ）。長辺 2560px、WebP（WebP を書き出せないブラウザは JPEG / PNG）、200KB 未満で縮小不要なもの・GIF・AVIF・1 割以上小さくならないものは原本のまま。10MB の上限は圧縮後のサイズにかかる。既存のファイルは変換されない。以前に上げた画像は `pnpm media:recompress`（Neon は `pnpm media:recompress:neon`）でまとめて変換する。引数なしは空実行、`--apply` で変換して DB の参照（商品画像・商品説明内の画像・設定）を新しい URL に書き換え、元ファイルは残して `scripts/output/` に一覧を書き出す。公開側のキャッシュが切り替わったあと `--delete-originals` で元ファイルを消す（最新の一覧を自動で使う）
- アップロードは `/api/upload` が `media` テーブルに登録する（媒體庫 `/management/media`）。商品側は URL で参照するだけなので、商品削除でファイルを消さない。ファイルの削除は `actions/media.ts` の `deleteMedia`（使用中なら拒否）。「使用中」は `usageByUrl`（lib/queries/media.ts）が決める: 商品の画像・動画に加えて、商品說明の HTML 内の画像と、設定（ヒーロー画像・網站圖示）からの参照も数える。ファイルの URL を保存する場所を増やしたら、ここと `scripts/recompress-media.ts` の `REFERENCES` の両方に足す。媒體庫は 使用中／未使用 で絞り込め、「刪除未使用的檔案」（`deleteUnusedMedia`）で今の検索・種類の絞り込みに合う未使用ファイルをまとめて消す。サーバー側で 1 件ずつ使用状況を確かめ直し、アップロードから 24 時間以内のファイルは消さない（未保存の商品フォームのものかもしれないため。`MEDIA_CLEANUP_MIN_AGE_MS`）。e2e は検索でその回のファイルだけに絞り、DB の `created_at` を直接ずらして試す。商品フォームの画像欄は `MediaPickerDialog` で既存画像を選べる
- 商品の並び順は商品一覧のドラッグ＆ドロップ（dnd-kit）で決める。`reorderProducts`（actions/products.ts）が `sort_order` を 0 から振り直す（`updated_at` を動かさないよう生 SQL）。新規商品は先頭に入る。商品フォームに排序の数字欄は無い。管理側・公開側とも `sort_order` 昇順 → `created_at` 降順
- 並び替えはすべて dnd-kit のドラッグ＆ドロップ（数字入力・矢印ボタンは置かない）。一覧は `DragHandle`（components/management/drag-handle.tsx）＋ `useOptimistic` で放した時点で保存、フォーム内（画像・動画・相關商品）はフォームの値を入れ替えるだけ。分類は同じ階層内だけ動かせる（`reorderCategories`）。新規分類はその階層の末尾に入る
- ファイルを選ぶ UI は `FileDropZone`（components/management/file-drop-zone.tsx）で包み、パソコンからのファイルのドラッグ＆ドロップも受ける（商品画像・動画・説明文エディタ・設定の画像・媒體庫）。`accept` で image / video を指定し、対象外の形式はトーストで拒否する
- 管理画面の日付入力は `DatePicker`（components/management/date-picker.tsx）を使う。ボタンを押すと shadcn の `Calendar`（`react-day-picker`、表示は zh-TW）が Popover で開く。`<input type="date">` / `datetime-local` は置かない。値はネイティブの日付入力と同じ形の文字列（`YYYY-MM-DD`、`withTime` なら `YYYY-MM-DDTHH:mm`、空文字で未設定）なので、フォームや URL にそのまま入る。`min` / `max` で選べる範囲、清除は Popover 内のボタン。使っているのは歷史紀錄の期間の絞り込みと、商品フォームの預設上架時間（`withTime`）。e2e は `data-testid="date-picker"` の中の `button[data-day="<zh-TW の日付>"]` を押す
- 管理用タグは `products.tags`（text[]、公開側には出さない）。候補は `listProductTags()`、入力 UI は `TagsField`
- 商品フォームは 5 タブ＋上下の固定保存バー。項目を増やすときは `TAB_FIELDS`（product-form.tsx）にフィールド名を登録するとエラー時にそのタブへ切り替わる。`LocalizedField` は `max` で字数カウンタ、`locale`/`onLocaleChange` で言語タブを外から制御できる
- Neon（ホスト型 DB）は git 管理外の `.env.neon` で切り替える。スキーマを変えたらローカルの `pnpm db:migrate` に加えて `pnpm db:migrate:neon` も流す。`pnpm dev:neon` で Neon に繋いだ dev サーバー。接続文字列やパスワードは出力・コミットしない
- スキーマ変更は `pnpm db:generate` → 生成 SQL を確認（データ移行が要るなら UPDATE を挟む）→ `pnpm db:migrate`。generate が列の作成／リネームを聞いてくる場合は TTY が要る
- 公開サイトの色・フォントは `app/globals.css` の `.site` トークン（`bg-paper` / `text-ink` / `text-ink-2` / `bg-brand` / `bg-tint` / `bg-tint-soft` / `border-line`）だけを使う。方向性は「ドイツのブランドショップ」（白＋ブランド色 1 色＋淡い帯色。既定は冷杉綠、Lora＋Libre Franklin、長方形ボタン）。shadcn のトークンは管理画面専用。中国語のフォントは言語で分ける: 繁体字は Noto Sans TC / Noto Serif TC、簡体字ページ（`html[lang^="zh-Hans"]`）は Noto Sans SC / Noto Serif SC を先に使う（TC には簡体字にしかない字が無く、端末のフォントに落ちて書体が混ざるため）
- 設定画面は 3 タブ（網站名稱與標誌／外觀／購買連結）で、保存ボタンは 1 つ（全タブまとめて保存）。項目を増やすときは `TAB_FIELDS`（settings-form.tsx）にフィールド名を登録すると、エラー時にそのタブへ切り替わる
- 公開サイトのサイト名は管理画面の「設定 → 網站名稱」（`siteName`）。ヘッダー・フッターのロゴ文字（`Wordmark` の `name`）、ブラウザのタブタイトル、フッターの © 行に使う。空欄なら `webner`。ロゴ文字の色は「網站名稱顏色」（`siteNameColor`、`#rrggbb`、既定 `#333333`）で、配色テーマとは独立。言語別のサイト名（辞書の `meta.siteTitle`）は廃止
- 公開サイトのロゴは画像にもできる。管理画面の「設定 → 標誌圖片」（`logoUrl`）に画像を上げると、ヘッダー・フッターの `Wordmark`（components/site/wordmark.tsx）が文字ロゴの代わりにその画像を出す（高さ 52px 固定、幅は画像の比率どおり。`next/image` に `imageSrc` を通して渡す。`alt` はサイト名）。空なら従来どおりサイト名の文字ロゴ。「網站名稱顏色」は画像には効かない。サイト名はタブタイトルと © 行に引き続き使う。画像は余白なし・背景透過の横長 PNG を想定（余白や背景は加工しない）。設定の JSON に URL が入るので、媒體庫の「使用中」判定と `media:recompress` は追加の対応なしで効く
- 公開サイトの閲覧数は自前で数える（Cookie・IP は保存しない）。ブラウザ側の `ViewTracker` / `ProductViewTracker`（components/site/view-tracker.tsx）が `/api/track` に送り、`view_stats`（日付×種類×商品×言語のカウンタ、日付は `Asia/Taipei`）に加算する。種類は `page`（ページ表示ごと）・`product`（商品ページ、同一セッション同一商品は 1 回）・`shop`（`<a data-track-shop>` のクリック。商品ページでは値に商品 ID）。クローラー（UA 判定）と管理画面にログイン中の人は数えない。ショップへのリンクを増やすときは `data-track-shop` を付ける。集計は `lib/queries/stats.ts`、表示は管理画面の總覽。期間は 7 / 30 / 90 日を切り替えられる（`STATS_PERIODS`、既定は 30 日。URL の `?days=` でサーバー側、`parseStatsPeriod`）。期間の瀏覽量は同じ長さの直前の期間との増減、前往商店の点擊は商品頁瀏覽に対する割合、商品ランキングは商品ごとの点擊率（点擊 ÷ 商品頁瀏覽）も出す。日別の折れ線は `components/management/views-line-chart.tsx`（チャート用ライブラリなしの SVG。ラベル文はサーバー側で作って渡す）。`/api/track` は proxy の matcher 外（Basic 認証・ロケール転送の対象外）
- 管理画面の履歴は `activity_logs`（追記のみ）。`/management/history` に 操作紀錄／登入紀錄 の 2 タブ（絞り込み・ページ送りは URL のクエリでサーバー側、50 件ずつ）。**DB を書き換えるサーバーアクション・API を増やしたら必ず `recordHistory`（lib/history-log.ts）を呼ぶ**。更新は保存前後のスナップショット（`productSnapshot` など）を `diffSnapshots` に渡して変更された項目だけを残す。操作の種類は `lib/history.ts` の `OPERATION_ACTIONS`、表示名は `lib/i18n/admin.ts` の `history.actions` / `history.fields` に足す。ログインの成功・失敗（理由つき。入力されたメールアドレスは残すがパスワードは残さない）とログアウトは `auth.ts` と `actions/auth.ts` で記録する。IP と User-Agent も保存する。`recordHistory` は例外を投げない（履歴の書き込み失敗で操作自体を失敗にしない）。actor / target は外部キーにせず文字で写しておく（アカウントや商品を消しても履歴が読めるように）
- 履歴からの復元は商品だけ。商品の更新・削除（一括の刪除・加入分類を含む）の履歴には、変更前の商品の中身そのもの（`ProductRestore`、lib/history.ts。`productRestoreData` が作り `recordHistory({ restore })` で `details.restore` に入る）を残す。履歴の行を開くと「還原到這次變更之前」／「還原已刪除的商品」が出て、`restoreProduct`（actions/product-restore.ts）が書き戻す。既存の商品は文言・画像・動画・分類・相關商品・タグ・ラベルを上書きし、公開状態・予約・並び順は変えない。削除済みの商品は同じ ID で草稿として一覧の先頭に作り直す。無くなった分類・相關商品は外し、他の商品が使っているスラッグ・品項は奪わない（作り直しのスラッグは `-restored`）。媒體庫から消したファイルは戻らない。復元も `product.restore` として履歴に残り、それ自体を復元で取り消せる。この機能より前の履歴、Excel 取り込み・状態変更・並び替えの行には復元ボタンは出ない。履歴一覧は `details.restore` を読み込まず有無だけを返す（`listHistory` の `restorable`）。フォームを通さずに商品の中身を変える処理を足したら `restore` も渡す
- パスワードログインの試行制限は `lib/auth/login-limit.ts`（`LOGIN_LIMIT`）。履歴（`activity_logs`）の失敗ログインを直近 15 分で数える: 同じメールアドレス×同じ IP で 10 回、同じメールアドレスで 20 回（IP 問わず）、同じ IP で 30 回（アドレス問わず）。超えると正しいパスワードでも拒否し、いちばん古い失敗が 15 分を過ぎると解ける。ログイン成功でそのアドレスの回数は 0 に戻る。制限による拒否（理由 `rate_limited`）自体は回数に数えない（数えると再試行のたびにロックが延びる）。判定は `auth.ts` の `authorize`（`/api/auth` を直接叩かれても効く）、画面の文言は `actions/auth.ts`。Google ログインは対象外。e2e は架空の IP（`x-forwarded-for`）とアドレスで試すので、本物のログインはロックされない
- パスワードはメール送信なしで扱う。本人の変更はサイドバーのユーザーメニュー「變更密碼」（`ChangePasswordDialog` → `changeOwnPassword`、現在のパスワードを照合。Google だけで使ってきたアカウントは「設定密碼」で最初のパスワードを付ける）。忘れたときはオーナーが管理員一覧の行メニュー「產生重設密碼連結」で招待と同じ `/management/invite/<token>` のリンクを出す（`regenerateInvite`。使用中のアカウントなら再設定用の文言になり、新しいパスワードを設定するまで元のパスワードは有効）。履歴は `admin.password_change` / `admin.password_link` / `admin.password_reset`。リンクでの再設定はログイン成功と同じくそのアドレスの失敗回数を 0 に戻す。セッションは JWT（8 時間）なので、変更・再設定しても他の端末のログイン中セッションは期限まで残る
- 保存の衝突検知（商品・分類・設定の各フォーム）: フォームは読み込んだ時点の `updated_at` を覚えておき、保存時に `SaveGuard`（lib/save-conflict.ts）として送る。その後に誰かが保存していたら何も書き込まず `CONFLICT_FIELD` で失敗を返し、`SaveConflictDialog` が「繼續編輯／重新載入／仍然儲存（`force`）」を聞く。文言の「誰がいつ」は履歴から引く（lib/save-conflict-message.ts）。商品の並び替え・複製時の位置ずらしは生 SQL で `updated_at` を動かさないので衝突にならない。フォームを通さずに商品の内容を変える処理を足すときは `updated_at` を進める（`addProductsToCategory` 参照）。編集フォームを増やしたら同じ仕組みを付ける
- 未保存での離脱警告（商品・分類・設定の各フォーム）: `useUnsavedGuard(form.formState.isDirty)`（components/management/unsaved-guard.tsx）を呼び、返ってくる `dialog` を描画する。タブを閉じる・再読み込みはブラウザ標準の確認（`beforeunload`）、管理画面内のリンクはクリックを止めて「繼續編輯／不儲存並離開」を聞く。フォームから離れるボタン（取消）は `router.push` ではなく `leave(href)` を使う。ブラウザの戻るボタンとログアウトは対象外。保存後もその画面に残るフォームは保存成功時に `form.reset(values)` で未保存状態を戻す（戻さないと警告が出続け、他の人にも「編集中」と見え続ける）。編集フォームを増やしたら `usePresenceEditing` と一緒に付ける
- 商品の Excel 取り込みは `/management/products/import`（.xlsx のみ）。シートの形（1〜2 行目が見出し、A〜S 列。A 序 / B 分類 / C 品項 / D 分工は読まない / E〜G 中文 / H〜K 德文 / L〜O 英文 / P〜S 簡中）と行の解釈は `lib/product-import.ts`（クライアントからも使う純粋関数）。ブラウザで `read-excel-file/web-worker` で読み、プレビュー（`checkProductImport`）→ 10 行ずつ `importProducts`（actions/product-import.ts）→ 最後に `finishProductImport` が履歴に 1 行。商品の照合は `products.item_name`（品項、管理用・unique・公開側に出さない。商品フォームの「分類與規格」タブで編集可）、無ければ品項未設定の商品を繁体字名で照合。新規は草稿で一覧の末尾にシート順、容量は品項から抜く（`extractVolume`）。既存は Excel に値があるセルだけ上書き（空欄は残す。画像・動画・状態・リンクは触らない）、分類は商品がその分類か子分類に入っていなければ先頭に足す。分類は繁体字名で照合し、無ければ大分類として作る。內文は空行で段落・改行は `<br>` の HTML に変換（`descriptionToHtml`）。どの言語にも品名がない行は読み飛ばす。e2e は `e2e/xlsx.ts` でその場で .xlsx を作る
- 商品の Excel 書き出しは商品一覧の「匯出 Excel」（`GET /management/products/export`、ルートハンドラ。要ログイン）。取り込みと同じ A〜S 列の形で全商品を一覧の順に出す（`buildProductSheet`、lib/product-import.ts。見出しは `SHEET_HEADINGS` を取り込みと共有）。.xlsx は Excel 用ライブラリを使わず `lib/xlsx-write.ts`（文字セルだけの最小の書き出し。e2e も同じものを使う）で作る。商品說明は HTML を文字に直して出す（`descriptionToText`。段落は空行、`<br>` は改行、リストは「・」。太字・リンク・画像はセルに入らない）。そのため取り込み側は、セルの文字が保存済みの說明を文字にしたものと同じなら HTML を上書きしない（`sameDescription`）。書き出したシートを直して取り込み直しても、触っていないセルの書式は残る。品項のない商品は書き出されるが、取り込み直すと読み飛ばされる
- 管理画面のリアルタイム機能（オンライン表示・保存の通知・入力中の欄の枠・カーソル）は、Next とは別に動く中継用の Cloudflare Worker（`party/live.ts`、`partyserver`、Durable Object 1 部屋、設定は `wrangler.jsonc`、名前は `webner-live`）を通す。DB には何も保存しない（`admin_presence` テーブルと 15 秒ごとのポーリングは廃止）。ローカルは `pnpm live:dev`（localhost:1999）、デプロイは `pnpm live:deploy`。Next 側の環境変数は `LIVE_HOST`（スキームなし）と `LIVE_SECRET`、Worker 側は同じ値の `LIVE_SECRET`（ローカルは git 管理外の `.dev.vars`、本番は `wrangler secret put LIVE_SECRET`）と `ALLOWED_ORIGINS`（`wrangler.jsonc` の vars。localhost は常に許可）。どちらかが未設定なら機能ごと無効で、管理画面は「線上 1 人」のまま普通に動く。Worker は別ドメインでセッション Cookie が届かないため、`GET /api/presence/token` がログイン中の管理員に 60 秒有効の署名付きトークン（`lib/live/token.ts`、HMAC。名前・メール・画像を含む）を出し、ブラウザは接続して最初のメッセージ（`hello`）でそれを見せる（URL には載せない）。`hello` が通るまでその接続には何も中継されない。通信の形式は `lib/live/protocol.ts`（Worker とブラウザで共有、依存なし。Worker は `party/tsconfig.json` で別に型チェックされ、ルートの tsconfig からは除外）。ブラウザ側は `PresenceProvider`（components/management/presence.tsx、dashboard レイアウト内）が `partysocket` で 1 本つなぎ、画面遷移・未保存状態・タブの表示／非表示・フォーカスの移動のたびに自分のタブの状態を送る。ヘッダーの `PresenceMenu` が「線上 N 人」と各人の画面（商品・分類の名前は `POST /api/presence/labels` で引く）、`PresenceNotice` が編集画面（`isEditPath`）を他の人も開いているときの警告（ロックはしない）。**保存の通知**: 編集画面の内容を書き換えるクライアント側の処理は、サーバーアクション成功後に `announceChange("saved" | "deleted", [画面のパス])` を呼ぶ（商品・分類・設定のフォーム、一覧の削除・状態変更・一括操作、履歴からの復元）。その画面を開いている他のタブに「剛剛儲存了這個畫面的內容」の帯（`data-testid="live-change"`、重新載入／關閉）が出る。通知は補助で、データを守るのは保存時の衝突検知（DB 側）。**入力中の欄**: フォーカスのある `Field`（components/ui/field.tsx）をラベルの文字＋同じラベル内の順番で伝え（`lib/live/fields.ts`。id や name はブラウザごとに違う／無いため）、同じ画面の相手側でその欄に名前つきの枠が出る。欄が非表示のタブ内にあるときは、そのタブの見出しに枠が出る。フォームの欄は `Field` と `FieldLabel` で作れば自動で対象になる。**カーソル**: 管理画面を表示中の相手のポインタを名前つきで描く（`LiveOverlay`、components/management/live-overlay.tsx。枠もここ）。別の画面にいる相手は薄く、名前の横にその画面名（`screenLabel`）を付ける。画面を移った直後は、次にポインタを動かすまで消える。位置はコンテンツ領域（`data-live-area`）の幅に対する割合と上端からの px で送り、表示中の相手が 1 人でもいる間だけ送信する。色は管理員ごとに固定（`liveColor`）。フォームを増やしたら `usePresenceEditing(form.formState.isDirty)` を呼ぶ。`usePathname()` は Suspense の内側で読む（Cache Components の動的ルートでエラーになるため）。`/api/presence/*` は proxy でログイン必須。e2e は Worker が動いている前提（`pnpm live:dev`）
- 商品の翻訳の入力状況は `lib/product-translation.ts` の `translationStatus`（クライアントからも使う純粋関数）で決める。4 言語それぞれについて、商品名稱と商品說明は必須、簡短介紹はどれかの言語に入っているときだけ必須。状態は complete / partial / empty。商品一覧の「翻譯」列のチップと絞り込み、總覽の「翻譯進度」（`getTranslationProgress`、未完成の件数は `/management/products?translation=<locale>` へのリンク）が同じ関数を使う。判定する項目を変えるときはこの関数だけを直す
- 商品の複製は商品一覧の行メニュー「建立副本」（`duplicateProduct`、actions/products.ts）。文言・画像・動画・分類・相關商品・タグ・ラベルを写した草稿を元商品のすぐ下に作り、その編集画面を開く。スラッグは `<元>-copy`（重なれば `-copy-2`…）、品項（unique）と予約公開は写さない。ファイルは複製せず同じ URL を参照する。履歴は `product.duplicate`
- 商品一覧の一括操作: 行のチェックボックス（見出しのチェックで表示中の全件）で選ぶと `BulkActions`（products/components/bulk-actions.tsx）のバーが出る。變更狀態（`setProductsVisibility`）・加入分類（`addProductsToCategory`、既存の分類の末尾に足すので主要分類は変わらない）・刪除（`deleteProducts`、確認あり）。対象は「チェック済みで、今の検索・絞り込みで表示中の行」だけ。履歴は商品ごとに 1 行ずつ（`product.visibility` / `product.update` / `product.delete`）。一括操作を増やすときは actions/products.ts の `parseBulkIds`（最大 500 件）と `refreshProducts` を使う
- ショップ（japanaceshop.com）へのリンクは公開サイトで全部隠している（2026-12-13、依頼による。ヘッダーとフッターのボタンは削除、スマホメニュー・トップの案内帯・商品ページのボタンは `getPublicSettings` が `HIDE_SHOP_LINKS`（lib/queries/public/index.ts）で `showShopLink` を常に false にして消す）。管理画面の「設定 → 購買連結」の ON/OFF は今は効かない。戻すときは `HIDE_SHOP_LINKS` を false にする。フッターとトップ・About の「台湾の公式パートナー／会社名・Taipei」の表示も削除済み
- 公開サイトの SEO: 正式ドメインは環境変数 `NEXT_PUBLIC_SITE_URL`（末尾スラッシュなし。`siteUrl()`、lib/site-url.ts。未設定なら `AUTH_URL` → Vercel の本番ドメイン → localhost）。検索に載せる公開ページの `generateMetadata` は `pageMetadata({ locale, path, title, description, image })`（lib/seo.ts）を返す。canonical・hreflang（公開中の言語＋ `x-default` は de）・Open Graph・Twitter カードをまとめて出す（パスは相対で渡し、ロケールレイアウトの `metadataBase` が絶対 URL にする）。Next は `openGraph` や `alternates` をページ側の値で丸ごと置き換えるので、ページで個別に書かずこの関数に引数を足す。共有時の画像はページの画像 → ヒーロー画像 → 内蔵アイコンの順。`noindex` を渡したページ（隱藏の商品）は canonical と hreflang を出さない。公開ページを増やしたら `pageMetadata` を返し、`app/sitemap.ts` にパスを足す。`app/sitemap.ts` は全言語×（トップ・商品一覧・About・分類・公開中の商品）を hreflang つきで出す（リクエストごとに生成、中身はキャッシュ済みのクエリ）。`app/robots.ts` は `/management`・`/api/`・プレビューを除外して sitemap の場所を示す。構造化データ（JSON-LD）はトップページだけで、Organization（サイト名・ロゴ）と WebSite。商品には価格がないので Product は出していない
- 公開ページで DB を読むときは `lib/queries/public` の `"use cache"` 関数を使い、管理側の書き込みでは `updateTag`（`lib/cache-tags.ts`）を呼ぶ
- favicon は管理画面の「設定 → 網站圖示」（`faviconUrl`）で差し替えられる。アップロードした画像をそのまま `icon` / `apple-touch-icon` に使い（背景色などの加工はしない）、未設定なら `public/favicon.ico`（16/32/48）・`public/icon.png`（512）・`public/apple-icon.png`（180）の内蔵アイコン（japanaceshop.com の白い葉のマークを冷杉綠 `#174131` の地に載せたもの）。公開側は `lib/site-icons.ts` の `siteIcons()` を `generateMetadata` から出す。管理画面側はルートレイアウト内の `SiteIconLinks`（`<link>` を直接描画、設定はキャッシュを通さず `getSiteSettings()` で読む）。管理画面のレイアウトで `getPublicSettings()`（`use cache`）を読むと、設定保存直後の遷移で dev が「new Date() while prerendering」（サイドバーの `auth()`）を出すため。`app/` に `favicon.ico` / `icon.png` を置くと Next が別のリンクを自動で足すので置かない
- ルートレイアウトは 2 つ（`app/(site)/[locale]/layout.tsx` と `app/(management)/management/layout.tsx`）。`app/layout.tsx` は置かない
- 公開サイトの配色は管理画面の「設定 → 展示網站配色」で選ぶ（`site_settings` の `siteTheme`）。配色の一覧は `lib/site-themes.ts`（18 種、先頭が既定の冷杉綠 `d-tanne`）。`app/(site)/[locale]/layout.tsx` が `<html data-theme>` と、その配色 1 つ分の `<style>` を出して `.site` のトークンを上書きする。既定の冷杉綠は `app/globals.css` の `.site` に書いてある値そのものなので、既定を変えるときは `DEFAULT_SITE_THEME` と `.site` の両方を直す。公開側の配色切替 UI（レビュー用）は撤去済み。設定画面では現在の配色を 1 行で出し、一覧と実際の公開サイトのプレビュー（同一オリジンの iframe に `data-theme` と配色の CSS を書き込むだけで、保存はしない）はダイアログ内（`settings/theme-field.tsx`）
- Basic 認証は `BASIC_AUTH_USER` と `BASIC_AUTH_PASSWORD` の両方を設定すると有効（`lib/basic-auth.ts`、`proxy.ts` の先頭で判定）。公開ページと管理画面の両方にかかり、`/api/auth`・`/uploads`・静的ファイルは対象外（proxy の matcher 外）。未設定なら無効。公開時は 2 つの環境変数を消すだけ
- 見た目の変更は `pnpm shoot <paths>` で 390 / 820 / 1440 幅を撮って目視し、`pnpm e2e:site` を通す

## 技術スタック

- **Next.js**（App Router）
- 公開側: `/`、管理画面: `/management` 配下。middleware で分離し、未ログインは管理画面に入れない
- 管理画面の認証: メール（Gmail）＋パスワード、および Google ワンボタンログインの2方式。アカウントは招待制（メールアドレス許可リスト）
- 管理画面の UI 言語は繁体字中国語（zh-TW）。公開側のデフォルト言語はドイツ語（de）
- インフラは開発の最後に決める。開発中はローカル PostgreSQL ＋ ローカルファイル保存で進め、本番は差し替えるだけにする（README 4.4）
  - DB は PostgreSQL。Drizzle 経由でアクセスし、接続先は `DATABASE_URL` のみで切替
  - ファイル保存はストレージインターフェースを挟み、ローカル／S3 互換（R2）を切替可能にする
  - 本番固有の設定（ドメイン、OAuth リダイレクト先、ストレージ公開 URL）はすべて環境変数に置く
- 商品説明はリッチテキスト、動画はファイルアップロードと URL 埋め込みの両対応
- 既存ショップ（japanaceshop.com）へのリンクは設定で ON/OFF できるようにする（将来外す可能性あり）

## Git / Commit ルール

- コミットメッセージは **英語** で書く
- メッセージは **1行のみ**（本文・フッターは付けない）
- `Co-Authored-By: Claude ...` など **Claude 名義の Co-author 行は付けない**
- 形式の例:

```
Add language switcher with de/en/zh-TW/zh-CN order
```

## 参考プロジェクト

- `git@github.com:ppppppsmash/ecommerce-admin`（private、SSH のみ）: 管理画面の **デザインと画面パターン**（shadcn/ui、Heading＋Separator＋DataTable、cell-action、alert-modal、react-hook-form＋zod のフォーム、image-upload のサムネイル UI）を参考にする
- 認証（Clerk）、ORM（Prisma）、画像（Cloudinary）、決済（Stripe）、マルチストア（`[storeId]`）、Size/Color/Billboard/Order は流用しない。詳細は `README.md` の「8. 参考プロジェクト」

## 言語 / i18n

- 対応言語と優先順: ドイツ語 (de) → 英語 (en) → 繁体字中国語 (zh-TW) → 簡体字中国語 (zh-CN)
- 詳細は `README.md` の「4.1 言語仕様」を参照
- 繁体字中国語（zh-TW）は依頼元の希望で **公開側だけ非表示**（2026-11-24）。`lib/i18n/locales.ts` の `HIDDEN_PUBLIC_LOCALES` で外しており、公開側は `PUBLIC_LOCALES` / `isPublicLocale` を使う（言語切替・hreflang・静的生成・検索）。`/zh-TW/...` は `proxy.ts` が同じページの現在の言語へリダイレクトする。管理画面の入力欄・DB の内容・`lib/i18n/public/zh-TW.ts` は残しているので、戻すときは `HIDDEN_PUBLIC_LOCALES` を空にする。公開側の文言は引き続き 4 言語そろえる
