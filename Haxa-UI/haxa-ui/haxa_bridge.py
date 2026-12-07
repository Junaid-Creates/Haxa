"""
HAXA 2.0 - new entry point.

Runs the HTML/CSS/JS interface in ui/ inside a desktop window (pywebview)
and reuses the same files, hashing and encryption as haxa2_0.py, so existing
vaults keep working.

Run it with:   python haxa_bridge.py
"""

import base64
import difflib
import json
import os
import secrets
import string
import time

import webview
from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from argon2.low_level import Type, hash_secret_raw
from cryptography.fernet import Fernet

# Same folder and file names as the original app
APP_FOLDER = os.path.join(os.getenv("APPDATA") or os.path.expanduser("~"), "SystemCacheHelper")
MASTER_FILE = os.path.join(APP_FOLDER, "msoffice.json")      # master hash + salt
VAULT_FILE = os.path.join(APP_FOLDER, "msworld.json")        # saved passwords (encrypted)
ATTEMPTS_FILE = os.path.join(APP_FOLDER, "attempts.json")    # login attempts / lockout
AGREEMENT_FILE = os.path.join(APP_FOLDER, "agreement.json")  # first-run agreement
os.makedirs(APP_FOLDER, exist_ok=True)

LOCK_SECONDS = 15 * 60
MAX_ATTEMPTS = 3
LETTERS_DIGITS = string.ascii_letters + string.digits


def read_json(path, default):
    try:
        with open(path, "r") as f:
            return json.load(f)
    except (OSError, json.JSONDecodeError):
        return default


def write_json(path, data):
    with open(path, "w") as f:
        json.dump(data, f, indent=4)


def fail(msg):
    return {"ok": False, "msg": msg}


class Api:
    """Every public method here can be called from JavaScript."""

    def __init__(self):
        self._key = None          # encryption key, only in memory while unlocked
        self._window = None
        self._hasher = PasswordHasher()

    # ---------- helpers (underscore = not visible to JavaScript) ----------
    def _derive_key(self, password, salt):
        raw = hash_secret_raw(
            secret=password.encode(), salt=salt,
            time_cost=3, memory_cost=65536, parallelism=4,
            hash_len=32, type=Type.ID,
        )
        return base64.urlsafe_b64encode(raw)

    def _encrypt(self, text):
        return Fernet(self._key).encrypt(text.encode()).decode()

    def _decrypt(self, token):
        return Fernet(self._key).decrypt(token.encode()).decode()

    def _vault(self):
        data = read_json(VAULT_FILE, [])
        return data if isinstance(data, list) else [data]

    def _locked_msg(self):
        return fail("The vault is locked. Unlock it first.")

    # ---------- start-up ----------
    def status(self):
        master = read_json(MASTER_FILE, {})
        agreed = bool(read_json(AGREEMENT_FILE, {}).get("USER_AGREE", False))
        return {"has_master": bool(master.get("password")), "agreed": agreed}

    def accept_agreement(self):
        write_json(AGREEMENT_FILE, {"USER_AGREE": True})
        return {"ok": True}

    # ---------- master password ----------
    def create_master(self, password):
        if read_json(MASTER_FILE, {}).get("password"):
            return fail("A master password already exists.")
        if len(password) < 8:
            return fail("Use at least 8 characters for the master password.")
        salt = os.urandom(16)
        write_json(MASTER_FILE, {
            "password": self._hasher.hash(password),
            "salt": base64.b64encode(salt).decode(),
        })
        self._key = self._derive_key(password, salt)
        return {"ok": True}

    def login(self, password):
        master = read_json(MASTER_FILE, {})
        if not master.get("password"):
            return fail("No master password yet. Create one first.")
        if not password:
            return fail("Enter your master password.")

        state = read_json(ATTEMPTS_FILE, {"attempts": MAX_ATTEMPTS, "locked_until": None})
        if state.get("locked_until"):
            if time.time() < state["locked_until"]:
                left = int(state["locked_until"] - time.time())
                return fail(f"Too many wrong tries. Wait {left // 60} min {left % 60} s.")
            state = {"attempts": MAX_ATTEMPTS, "locked_until": None}

        try:
            self._hasher.verify(master["password"], password)
        except VerificationError:
            state["attempts"] -= 1
            if state["attempts"] <= 0:
                state["locked_until"] = time.time() + LOCK_SECONDS
                write_json(ATTEMPTS_FILE, state)
                return fail("Too many wrong tries. The vault is locked for 15 minutes.")
            write_json(ATTEMPTS_FILE, state)
            return fail(f"Wrong password. {state['attempts']} tries left.")

        write_json(ATTEMPTS_FILE, {"attempts": MAX_ATTEMPTS, "locked_until": None})
        self._key = self._derive_key(password, base64.b64decode(master["salt"]))
        return {"ok": True}

    def lock(self):
        self._key = None
        return {"ok": True}

    def quit(self):
        if self._window:
            self._window.destroy()

    # ---------- generate ----------
    def generate(self, usecase, length, mode, save):
        if self._key is None:
            return self._locked_msg()
        if not str(length).isdigit() or not 1 <= int(length) <= 100:
            return fail("Length must be a number from 1 to 100.")
        if save and not usecase:
            return fail("Enter what this password is for so you can find it later.")
        chars = LETTERS_DIGITS + (string.punctuation if mode == "complex" else "")
        password = "".join(secrets.choice(chars) for _ in range(int(length)))
        if save:
            vault = self._vault()
            vault.append({"usecase": usecase, "password": self._encrypt(password)})
            write_json(VAULT_FILE, vault)
            return {"ok": True, "password": password, "msg": "Password generated and saved."}
        return {"ok": True, "password": password, "msg": "Password generated. It was not saved."}

    # ---------- list / search ----------
    def entries(self):
        if self._key is None:
            return self._locked_msg()
        return {"ok": True, "entries": [
            {"id": i, "usecase": e["usecase"]} for i, e in enumerate(self._vault())
        ]}

    def search(self, query):
        if self._key is None:
            return self._locked_msg()
        vault = self._vault()
        names = [e["usecase"] for e in vault]
        q = query.lower()
        hits = [i for i, n in enumerate(names) if q in n.lower()]
        if not hits:
            close = difflib.get_close_matches(query, names, n=5, cutoff=0.5)
            hits = [i for i, n in enumerate(names) if n in close]
        if not hits:
            return fail("No saved password matches that name.")
        matches = []
        for i in hits[:8]:
            try:
                matches.append({"id": i, "usecase": names[i], "password": self._decrypt(vault[i]["password"])})
            except Exception:
                matches.append({"id": i, "usecase": names[i], "password": "(could not decrypt)"})
        return {"ok": True, "matches": matches}

    # ---------- update ----------
    def update(self, entry_id, kind):
        if self._key is None:
            return self._locked_msg()
        vault = self._vault()
        if not 0 <= entry_id < len(vault):
            return fail("That password was not found.")
        try:
            current = self._decrypt(vault[entry_id]["password"])
        except Exception:
            return fail("This entry could not be decrypted, so it can't be updated.")
        if kind == "complexity":
            extra = string.ascii_uppercase + string.punctuation
            count = 3
        else:
            extra = string.ascii_lowercase + string.digits
            count = 4
        new_password = current + "".join(secrets.choice(extra) for _ in range(count))
        vault[entry_id]["password"] = self._encrypt(new_password)
        write_json(VAULT_FILE, vault)
        return {"ok": True, "password": new_password, "msg": "Password updated and saved."}


def main():
    api = Api()
    here = os.path.dirname(os.path.abspath(__file__))
    api._window = webview.create_window(
        "HAXA 2.0",
        os.path.join(here, "ui", "index.html"),
        js_api=api,
        width=1040, height=680, min_size=(820, 560),
        background_color="#05070b",
    )
    webview.start()


if __name__ == "__main__":
    main()
