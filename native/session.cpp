// The phone's account session: Forumer's own accounts (forumer_core
// AccountStore), unlocked in this process and never handed out.
//
// The phone used to keep one random persona key in the WebView and send it
// with every request. Now the master secret, the persona keys and the private
// forums' keys stay here, in native memory, the way they stay in Forumer's
// backend on a desktop:
//
//   - the same vault (Argon2id + XChaCha20-Poly1305) and 24-word recovery
//     phrase, so a phrase written down on a desktop restores the same account
//     on the phone and the other way round;
//   - the same rotation policies (keep / manual / auto), alias and default
//     disclosure, and one-time keys for anonymous posts;
//   - private forums kept in the account's encrypted state (state.enc).
//
// The page asks for what it needs (sign this, seal that for forum X) and gets
// back only public things: posts, wire bytes, fingerprints. The one secret it
// ever sees is the recovery phrase, once, right after creating an account,
// and a forum's invite link when the user asks to share it.
//
// Node calls the engine from its main thread (call) and its worker pool
// (callAsync). Every call takes the session lock, but the slow parts -
// Argon2id when unlocking, mining proof-of-work - run outside it, so opening
// a private forum's message on the main thread never waits seconds for them.

#include "bridge_internal.h"

#include <sodium.h>

#include <nlohmann/json.hpp>

#include <algorithm>
#include <filesystem>
#include <map>
#include <mutex>
#include <optional>
#include <set>
#include <string>
#include <vector>

#include "forumer_core/account_store.h"
#include "forumer_core/crypto.h"
#include "forumer_core/flood.h"
#include "forumer_core/forums.h"
#include "forumer_core/identity.h"
#include "forumer_core/media.h"
#include "forumer_core/mnemonic.h"
#include "forumer_core/post.h"
#include "forumer_core/sync.h"

namespace forumer_bridge::detail {
namespace {

using json = nlohmann::json;
using forumer::Bytes;
using forumer::SecretBytes;
namespace post = forumer::post;
namespace identity = forumer::identity;
namespace sync = forumer::sync;
namespace forums = forumer::forums;
namespace media = forumer::media;

// Forumer's proof-of-work, as in forumer_backend.h and bridge.cpp.
constexpr int kPowBits = 16;
constexpr int kAnonymousPowBits = 20;
constexpr const char* kPublicForum = "public";

// Private files of an account the page may read and write (AccountStore
// savePrivate): which personas are muted, which replies were read, and which
// posts this account wrote (anonymous ones have one-time keys, so only this
// list says they are ours).
const std::set<std::string> kPageFiles = {"mutes", "read", "own"};

struct Session {
    std::mutex lock;
    std::optional<forumer::AccountStore> store;
    std::optional<identity::Account> account;
};

Session& session() {
    static Session s;
    return s;
}

void wipeString(std::string& text) {
    if (!text.empty()) sodium_memzero(text.data(), text.size());
    text.clear();
}

std::string takeString(json& req, const char* field) {
    if (!req.contains(field) || !req[field].is_string()) return {};
    std::string value = req[field].get<std::string>();
    // Best effort: the request JSON is ours alone and is dropped right after.
    auto& slot = req[field].get_ref<std::string&>();
    wipeString(slot);
    return value;
}

std::set<Bytes> keySet(const json& req, const char* field) {
    std::set<Bytes> out;
    if (!req.contains(field) || !req[field].is_array()) return out;
    for (const auto& item : req[field]) {
        if (!item.is_string()) continue;
        if (auto key = forumer::fromHex(item.get<std::string>())) out.insert(std::move(*key));
    }
    return out;
}

json accountsJson(const Session& s) {
    json list = json::array();
    std::string selected;
    if (s.store) {
        for (const auto& a : s.store->list()) list.push_back({{"id", a.id}, {"label", a.label}});
        selected = s.store->selectedId().value_or("");
    }
    return json{{"accounts", list},
                {"selected", selected},
                {"unlocked", s.account ? s.account->state().id : std::string()}};
}

json forumJson(const identity::ForumMembership& f) {
    return json{{"id", f.id},
                {"name", f.name},
                {"topic", sync::contentTopic(forums::topicName(f.id))},
                {"joinedMs", f.joinedMs}};
}

json meJson(const identity::Account& account) {
    const auto& st = account.state();
    json joined = json::array();
    for (const auto& f : st.forums) joined.push_back(forumJson(f));
    return json{{"id", st.id},
                {"label", st.label},
                {"policy", std::string(identity::toString(st.policy))},
                {"disclosure", std::string(identity::toString(st.defaultDisclosure))},
                {"alias", st.alias},
                {"persona", account.currentPersona().fingerprint()},
                {"personaKeyHex", forumer::toHex(account.currentPersona().publicKey())},
                {"followed", st.followed},
                {"forums", joined},
                {"restoring", st.restored},
                {"restoredAtMs", st.restoredAtMs}};
}

std::string withMe(Session& s, json extra = json::object()) {
    extra["me"] = meJson(*s.account);
    return succeed(std::move(extra));
}

bool save(Session& s) { return s.store && s.account && s.store->save(*s.account); }

const identity::ForumMembership* joinedForum(const Session& s, const std::string& id) {
    if (!s.account) return nullptr;
    return s.account->forum(id);
}

std::optional<forums::Forum> forumFor(const Session& s, const std::string& id) {
    const auto* member = joinedForum(s, id);
    if (!member) return std::nullopt;
    auto key = forums::keyFromText(member->key);
    if (!key) return std::nullopt;
    return forums::fromKey(*key, member->name);
}

// ── Accounts ────────────────────────────────────────────────────────────────

std::string open(Session& s, const json& req) {
    const std::string dir = req.value("dir", "");
    if (dir.empty()) return fail("The phone did not say where accounts are kept.", 500);
    if (!s.store) {
        std::error_code ec;
        std::filesystem::create_directories(dir, ec);
        std::filesystem::permissions(dir, std::filesystem::perms::owner_all,
                                     std::filesystem::perm_options::replace, ec);
        s.store.emplace(dir);
    }
    return succeed(accountsJson(s));
}

// The store, once open, is never replaced; its calls read and write files and
// keep no secrets, so the slow ones run without the session lock.
forumer::AccountStore* storeOf(Session& s) {
    std::lock_guard<std::mutex> guard(s.lock);
    return s.store ? &*s.store : nullptr;
}

std::string create(Session& s, json& req) {
    forumer::AccountStore* store = storeOf(s);
    if (!store) return fail("Accounts are not open yet.", 503);
    std::string password = takeString(req, "password");
    const std::string label = req.value("label", "");
    std::string phrase;
    auto result = store->create(label.empty() ? "Main" : label, password, phrase);
    wipeString(password);
    if (!result.ok()) return fail(result.error);
    std::lock_guard<std::mutex> guard(s.lock);
    s.account = std::move(result.account);
    // Shown once by the page, then forgotten there too.
    json out{{"phrase", phrase}};
    forumer::mnemonic::wipe(phrase);
    return withMe(s, std::move(out));
}

std::string unlock(Session& s, json& req) {
    forumer::AccountStore* store = storeOf(s);
    if (!store) return fail("Accounts are not open yet.", 503);
    std::string password = takeString(req, "password");
    const std::string id = req.value("id", "");
    auto result = store->unlock(id, password);
    wipeString(password);
    if (!result.ok()) return fail(result.error, 403);
    std::lock_guard<std::mutex> guard(s.lock);
    s.store->select(id);
    s.account = std::move(result.account);
    return withMe(s);
}

std::string restore(Session& s, json& req) {
    forumer::AccountStore* store = storeOf(s);
    if (!store) return fail("Accounts are not open yet.", 503);
    std::string phrase = takeString(req, "phrase");
    std::string password = takeString(req, "password");
    const std::string label = req.value("label", "");
    // Recover the persona counter from the authors this phone already holds.
    // More turn up as history arrives (noteKeys).
    const std::set<Bytes> known = keySet(req, "knownKeys");
    auto result = store->restore(phrase, label.empty() ? "Main" : label, password,
                                 [&known](const Bytes& pk) { return known.count(pk) > 0; });
    forumer::mnemonic::wipe(phrase);
    wipeString(password);
    if (!result.ok()) return fail(result.error);
    std::lock_guard<std::mutex> guard(s.lock);
    s.account = std::move(result.account);
    return withMe(s);
}

std::string lockAccount(Session& s) {
    s.account.reset();
    return succeed(accountsJson(s));
}

std::string changePassword(Session& s, json& req) {
    forumer::AccountStore* store = storeOf(s);
    std::string id;
    {
        std::lock_guard<std::mutex> guard(s.lock);
        if (!store || !s.account) return fail("Unlock an account first.", 401);
        id = s.account->state().id;
    }
    std::string oldPassword = takeString(req, "oldPassword");
    std::string newPassword = takeString(req, "newPassword");
    const std::string error = store->changePassword(id, oldPassword, newPassword);
    wipeString(oldPassword);
    wipeString(newPassword);
    if (!error.empty()) return fail(error);
    std::lock_guard<std::mutex> guard(s.lock);
    if (!s.account) return fail("Unlock an account first.", 401);
    return withMe(s);
}

std::string settings(Session& s, const json& req) {
    if (!s.account) return fail("Unlock an account first.", 401);
    if (req.contains("policy")) {
        auto policy = identity::rotationPolicyFrom(req.value("policy", ""));
        if (!policy) return fail("Choose keep, manual or auto.");
        s.account->setPolicy(*policy);
    }
    if (req.contains("disclosure")) {
        auto disclosure = identity::disclosureFrom(req.value("disclosure", ""));
        if (!disclosure) return fail("Choose persona, a name, or anonymous.");
        s.account->setDefaultDisclosure(*disclosure);
    }
    if (req.contains("alias")) {
        const std::string alias = req.value("alias", "");
        if (!alias.empty()) {
            if (const char* problem = post::aliasProblem(alias)) return fail(problem);
        }
        s.account->setAlias(alias);
    }
    if (req.contains("label")) {
        const std::string label = req.value("label", "");
        if (label.empty() || label.size() > 64) return fail("An account name is 1 to 64 characters.");
        s.account->setLabel(label);
    }
    if (!save(s)) return fail("Could not save the account.", 500);
    return withMe(s);
}

std::string rotate(Session& s) {
    if (!s.account) return fail("Unlock an account first.", 401);
    s.account->rotate();
    if (!save(s)) return fail("Could not save the account.", 500);
    return withMe(s);
}

std::string follow(Session& s, const json& req) {
    if (!s.account) return fail("Unlock an account first.", 401);
    const auto normalized = post::normalizeDomains({req.value("domain", "")});
    if (normalized.empty()) return fail("That is not a domain.");
    if (req.value("on", true)) {
        if (!s.account->follow(normalized.front())) return fail("You follow as many domains as Forumer allows.");
    } else {
        s.account->unfollow(normalized.front());
    }
    if (!save(s)) return fail("Could not save the account.", 500);
    return withMe(s);
}

// Public keys of this account's personas, from 0 to past the next unused one
// (as Forumer's extendOwnKeys), so the page can mark its own posts and
// replies to them. Public keys only.
std::string ownKeys(Session& s) {
    if (!s.account) return fail("Unlock an account first.", 401);
    const uint64_t to = s.account->state().nextIndex + identity::kRecoveryGap;
    const auto keys = identity::personaKeys(s.account->masterSecret(), 0, to);
    json out = json::array();
    for (const auto& k : keys) out.push_back(forumer::toHex(k));
    return succeed(json{{"keys", out}, {"next", s.account->state().nextIndex}});
}

// Posts by this account's personas turned up (history, or another device with
// the same phrase): never hand those personas out again, and while a restore
// is pending, resume as the newest one.
std::string noteKeys(Session& s, const json& req) {
    if (!s.account) return fail("Unlock an account first.", 401);
    const std::set<Bytes> seen = keySet(req, "keys");
    if (seen.empty()) return withMe(s);
    const uint64_t to = s.account->state().nextIndex + identity::kRecoveryGap;
    const auto keys = identity::personaKeys(s.account->masterSecret(), 0, to);
    bool changed = false;
    for (uint64_t i = 0; i < keys.size(); ++i) {
        if (seen.count(keys[i]) && s.account->notePersonaUsed(i, s.account->restorePending())) changed = true;
    }
    if (changed && !save(s)) return fail("Could not save the account.", 500);
    return withMe(s, json{{"changed", changed}});
}

std::string finishRestore(Session& s) {
    if (!s.account) return fail("Unlock an account first.", 401);
    s.account->finishRestore();
    if (!save(s)) return fail("Could not save the account.", 500);
    return withMe(s);
}

std::string loadPrivate(Session& s, const json& req) {
    if (!s.store || !s.account) return fail("Unlock an account first.", 401);
    const std::string name = req.value("name", "");
    if (!kPageFiles.count(name)) return fail("That file isn't the page's.", 403);
    auto text = s.store->loadPrivate(*s.account, name);
    if (!text) return fail("That file is damaged.", 500);
    return succeed(json{{"text", *text}});
}

std::string savePrivate(Session& s, const json& req) {
    if (!s.store || !s.account) return fail("Unlock an account first.", 401);
    const std::string name = req.value("name", "");
    if (!kPageFiles.count(name)) return fail("That file isn't the page's.", 403);
    const std::string text = req.value("text", "");
    if (text.size() > 256 * 1024) return fail("That is too large to keep.");
    if (!s.store->savePrivate(*s.account, name, text)) return fail("Could not save that.", 500);
    return succeed(json::object());
}

// ── Signing ─────────────────────────────────────────────────────────────────

std::string sign(Session& s, const json& req) {
    std::unique_lock<std::mutex> guard(s.lock);
    if (!s.account) return fail("Unlock an account first.", 401);
    if (s.account->restorePending() && !req.value("evenWhileRestoring", false)) {
        return fail("This account is still being restored: posting waits until its history has arrived.", 409);
    }
    const std::string kind = req.value("kind", "");
    post::Draft draft;
    if (kind == "post") draft.kind = post::Kind::Post;
    else if (kind == "reply") draft.kind = post::Kind::Reply;
    else return fail("That message is not a Forumer post.");

    const std::string forumId = req.value("forum", kPublicForum);
    std::optional<forums::Forum> pf;
    if (forumId != kPublicForum) {
        pf = forumFor(s, forumId);
        if (!pf) return fail("You are not in that private forum.", 404);
    }
    draft.forum = forumId;
    draft.title = req.value("title", "");
    draft.body = req.value("body", "");
    draft.root = req.value("root", "");
    draft.parent = req.value("parent", "");
    draft.timestampMs = req.value("timestampMs", static_cast<int64_t>(0));
    if (req.contains("domains") && req["domains"].is_array()) {
        for (const auto& domain : req["domains"]) {
            if (domain.is_string()) draft.domains.push_back(domain.get<std::string>());
        }
    }
    if (draft.kind == post::Kind::Post) {
        draft.domains = post::normalizeDomains(draft.domains);
        if (draft.domains.empty()) draft.domains = {"general"};
    }

    identity::Disclosure disclosure = s.account->state().defaultDisclosure;
    if (req.contains("disclosure")) {
        auto chosen = identity::disclosureFrom(req.value("disclosure", ""));
        if (!chosen) return fail("Choose persona, a name, or anonymous.");
        disclosure = *chosen;
    }
    const std::string alias = disclosure == identity::Disclosure::Alias ? s.account->state().alias : "";
    if (disclosure == identity::Disclosure::Alias && alias.empty()) {
        return fail("Choose a name in settings first.");
    }

    // Never sign with a persona something on this phone already shows was
    // used (another device with the same phrase, or history after a restore).
    const std::set<Bytes> known = keySet(req, "knownKeys");
    auto isKnown = [&known](const Bytes& pk) { return known.count(pk) > 0; };
    s.account->skipKnown(isKnown);
    const identity::Persona persona = s.account->personaForPost(disclosure);
    // Save at once: personaForPost may have allocated an index (auto, anonymous),
    // and a crash must never hand the same one out twice.
    if (!save(s)) return fail("Could not save the account.", 500);

    // A key's first post is mined a little harder, for the lane peers keep for
    // costlier new keys (flood.h layer 3). Anonymous already carries more.
    const bool fresh = !isKnown(persona.publicKey());
    const int pow = disclosure == identity::Disclosure::Anonymous
                        ? kAnonymousPowBits
                        : fresh ? std::max(kPowBits, forumer::flood::kPriorityPowBits) : kPowBits;

    json me = meJson(*s.account);
    // Mining takes from a fraction of a second to many seconds: not under the lock.
    guard.unlock();
    post::Error error = post::Error::None;
    auto signedPost = post::sign(std::move(draft), persona, disclosure, alias, pow, &error);
    if (!signedPost) return fail(post::describe(error));
    std::vector<uint8_t> wire = sync::encodePost(*signedPost);
    if (wire.size() > sync::kMaxPayload) return fail("The signed post is too large.");
    // In a private forum everything on the wire is sealed with the forum's key.
    if (pf) wire = forums::sealWire(*pf, wire);
    return succeed(json{{"post", postJson(*signedPost)},
                        {"wireBase64", b64(wire)},
                        {"author", signedPost->authorDisplay()},
                        {"id", signedPost->id},
                        {"me", me}});
}

// ── Private forums ──────────────────────────────────────────────────────────

// The same link Forumer on a desktop makes (src/qml/links.js): an invite IS
// the forum's key. Non-ASCII in the name is escaped so the link decodes byte
// by byte everywhere.
std::string inviteLink(const identity::ForumMembership& f) {
    json payload{{"invite", f.key}, {"name", f.name}};
    const std::string text = payload.dump(-1, ' ', true);
    return "basecamp://intent/forumer.open?p=" + forumer::toBase64Url(Bytes(text.begin(), text.end()));
}

std::string forumCreate(Session& s, const json& req) {
    if (!s.account) return fail("Unlock an account first.", 401);
    auto forum = forums::create(req.value("name", ""));
    if (!forum) return fail("A forum name is 1 to 64 characters, without control characters.");
    identity::ForumMembership member{forum->id, forums::keyToText(forum->key), forum->name,
                                     req.value("nowMs", static_cast<int64_t>(0))};
    if (!s.account->joinForum(member)) return fail("You are in as many private forums as Forumer allows.");
    if (!save(s)) return fail("Could not save the account.", 500);
    return withMe(s, json{{"forum", forumJson(member)}});
}

std::string forumJoin(Session& s, const json& req) {
    if (!s.account) return fail("Unlock an account first.", 401);
    auto key = forums::keyFromText(req.value("key", ""));
    if (!key) return fail("That invite link is damaged.");
    std::string name = req.value("name", "");
    if (!forums::validName(name)) name = "Private forum";
    auto forum = forums::fromKey(*key, name);
    if (!forum) return fail("That invite link is damaged.");
    identity::ForumMembership member{forum->id, forums::keyToText(forum->key), forum->name,
                                     req.value("nowMs", static_cast<int64_t>(0))};
    if (const auto* already = s.account->forum(member.id)) {
        return withMe(s, json{{"forum", forumJson(*already)}, {"already", true}});
    }
    if (!s.account->joinForum(member)) return fail("You are in as many private forums as Forumer allows.");
    if (!save(s)) return fail("Could not save the account.", 500);
    return withMe(s, json{{"forum", forumJson(member)}});
}

std::string forumLeave(Session& s, const json& req) {
    if (!s.account) return fail("Unlock an account first.", 401);
    s.account->leaveForum(req.value("id", ""));
    if (!save(s)) return fail("Could not save the account.", 500);
    return withMe(s);
}

std::string forumInvite(Session& s, const json& req) {
    const auto* member = joinedForum(s, req.value("id", ""));
    if (!member) return fail("You are not in that private forum.", 404);
    return succeed(json{{"link", inviteLink(*member)}});
}

std::string forumSeal(Session& s, const json& req) {
    auto forum = forumFor(s, req.value("id", ""));
    if (!forum) return fail("You are not in that private forum.", 404);
    std::vector<uint8_t> payload;
    if (!unb64(req.value("wireBase64", ""), payload)) return fail("That message is not readable.");
    return succeed(json{{"wireBase64", b64(forums::sealWire(*forum, payload))}});
}

std::string forumOpen(Session& s, const json& req) {
    auto forum = forumFor(s, req.value("id", ""));
    if (!forum) return fail("You are not in that private forum.", 404);
    std::vector<uint8_t> sealed;
    if (!unb64(req.value("wireBase64", ""), sealed)) return fail("That message is not readable.");
    auto opened = forums::openWire(*forum, sealed);
    if (!opened) return fail("That message is not this forum's.");
    return succeed(json{{"wireBase64", b64(*opened)}});
}

// ── Media ───────────────────────────────────────────────────────────────────

// A whole preview (its pieces joined): checked against the author's signature
// and opened for the image the post signed. Returns the JPEG.
std::string previewOpen(Session& s, const json& req) {
    if (!req.contains("post")) return fail("A Forumer field is missing.");
    auto p = postFrom(req["post"]);
    if (!p) return fail("That message is not a Forumer post.");
    const size_t index = req.value("index", static_cast<size_t>(0));
    if (index >= p->content.media.size()) return fail("That post has no such image.");
    const post::MediaRef& ref = p->content.media[index];
    if (!media::usable(ref) || media::isVideo(ref.mime)) return fail("That attachment has no preview.");
    std::vector<uint8_t> blob;
    if (!unb64(req.value("blobBase64", ""), blob)) return fail("That preview is not readable.");
    auto sig = hexBytes(req.value("signatureHex", json("")));
    if (!sig || !forumer::crypto::verify(p->publicKey, media::previewMessage(p->id, index, blob), *sig)) {
        return fail("Its author didn't sign that preview.");
    }
    std::optional<forums::Forum> pf;
    if (p->content.forum != kPublicForum) {
        pf = forumFor(s, p->content.forum);
        if (!pf) return fail("You are not in that private forum.", 404);
    }
    auto jpeg = media::openPreview(blob, ref, pf ? &pf->key : nullptr);
    if (!jpeg) return fail("That preview doesn't open.");
    return succeed(json{{"jpegBase64", b64(*jpeg)}});
}

std::string mediaAsk(const json& req) {
    const std::string cid = req.value("cid", "");
    if (!media::cidShape(cid)) return fail("That is not a Storage CID.");
    return succeed(json{{"wireBase64", b64(sync::encodeMediaAsk(cid))}});
}

}  // namespace

std::optional<std::string> sessionCall(const std::string& op, const json& constReq) {
    if (op.rfind("session.", 0) != 0) return std::nullopt;
    json req = constReq;  // copied so secrets can be wiped from it
    Session& s = session();
    const std::string name = op.substr(8);
    // These take the lock themselves, around the parts that are quick.
    if (name == "create") return create(s, req);
    if (name == "unlock") return unlock(s, req);
    if (name == "restore") return restore(s, req);
    if (name == "changePassword") return changePassword(s, req);
    if (name == "sign") return sign(s, req);
    std::lock_guard<std::mutex> guard(s.lock);
    if (name == "open") return open(s, req);
    if (name == "accounts") return succeed(accountsJson(s));
    if (name == "lock") return lockAccount(s);
    if (name == "me") return s.account ? withMe(s) : fail("Unlock an account first.", 401);
    if (name == "settings") return settings(s, req);
    if (name == "rotate") return rotate(s);
    if (name == "follow") return follow(s, req);
    if (name == "ownKeys") return ownKeys(s);
    if (name == "noteKeys") return noteKeys(s, req);
    if (name == "finishRestore") return finishRestore(s);
    if (name == "loadPrivate") return loadPrivate(s, req);
    if (name == "savePrivate") return savePrivate(s, req);
    if (name == "forumCreate") return forumCreate(s, req);
    if (name == "forumJoin") return forumJoin(s, req);
    if (name == "forumLeave") return forumLeave(s, req);
    if (name == "forumInvite") return forumInvite(s, req);
    if (name == "forumSeal") return forumSeal(s, req);
    if (name == "forumOpen") return forumOpen(s, req);
    if (name == "previewOpen") return previewOpen(s, req);
    if (name == "mediaAsk") return mediaAsk(req);
    return fail("The Forumer engine does not know that request.");
}

}  // namespace forumer_bridge::detail
