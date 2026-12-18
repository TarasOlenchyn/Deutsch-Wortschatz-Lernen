# Auth email templates (Supabase Dashboard → Authentication → Emails → Templates)

The dashboard allows editing templates only after custom SMTP is configured (Authentication → Emails → SMTP Settings).

Supabase keeps one template per email type, so each email carries Ukrainian and English text.
All links use `token_hash` (handled by `js/core/supabase.js` → `verifyOtp()`), not `{{ .ConfirmationURL }}`:
the link works on any device and keeps tokens out of the `#` used by the router.

`{{ .RedirectTo }}` is the app URL the browser sent (`https://tarasolenchyn.github.io/Deutsch-Wortschatz-Lernen/`,
or `http://localhost:8000/` when testing locally). Supabase falls back to the Site URL when it is missing or not allowed.

## Confirm signup

Subject:

```
Підтвердіть пошту · Confirm your email — Deutsch Wortschatz lernen
```

Body:

```html
<h2>Deutsch Wortschatz lernen</h2>
<p>Вітаємо! Щоб завершити реєстрацію, підтвердіть свою адресу пошти:</p>
<p><a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=email">Підтвердити пошту</a></p>
<p>Якщо ви не реєструвалися, просто проігноруйте цей лист.</p>
<hr>
<p>Welcome! To finish signing up, please confirm your email address:</p>
<p><a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=email">Confirm email</a></p>
<p>If you did not sign up, you can ignore this email.</p>
```

## Reset password

Subject:

```
Новий пароль · Reset your password — Deutsch Wortschatz lernen
```

Body:

```html
<h2>Deutsch Wortschatz lernen</h2>
<p>Ви попросили змінити пароль. Відкрийте посилання, щоб задати новий:</p>
<p><a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=recovery">Задати новий пароль</a></p>
<p>Якщо це були не ви, проігноруйте лист — пароль не зміниться.</p>
<hr>
<p>You asked to reset your password. Open the link to set a new one:</p>
<p><a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=recovery">Set a new password</a></p>
<p>If this was not you, ignore this email — your password stays the same.</p>
```

## Change email address

Subject:

```
Підтвердіть нову пошту · Confirm your new email — Deutsch Wortschatz lernen
```

Body:

```html
<h2>Deutsch Wortschatz lernen</h2>
<p>Підтвердіть зміну адреси з {{ .Email }} на {{ .NewEmail }}:</p>
<p><a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=email_change">Підтвердити нову адресу</a></p>
<hr>
<p>Confirm the change of your address from {{ .Email }} to {{ .NewEmail }}:</p>
<p><a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=email_change">Confirm new email</a></p>
```

Magic link and invite templates are not used by the app; leave them as they are.
