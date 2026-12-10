-- Which kind of client started an OAuth flow, so the callback returns to it: the phone app
-- (APP_SCHEME://…) or the web app (PUBLIC_URL/oauth/done, same origin). Never a URL from the request.
ALTER TABLE oauth_states ADD COLUMN client TEXT NOT NULL DEFAULT 'app';
