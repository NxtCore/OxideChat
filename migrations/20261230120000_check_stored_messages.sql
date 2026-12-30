-- Messages stored without a turn of their own (imported, edited, or added through the API). A guard rule judges them with
-- the chat's next turn and clears the mark when it lets that turn through.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS guard_unchecked BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS idx_messages_guard_unchecked ON messages(chat_id) WHERE guard_unchecked;
