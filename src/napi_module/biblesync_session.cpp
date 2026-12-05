/* This file is part of node-bible-sync.

   Copyright (C) 2026 Tobias Klein <contact@tklein.info>

   node-bible-sync is free software: you can redistribute it and/or modify
   it under the terms of the GNU General Public License as published by
   the Free Software Foundation, either version 2 of the License, or
   (at your option) any later version.

   node-bible-sync is distributed in the hope that it will be useful,
   but WITHOUT ANY WARRANTY; without even the implied warranty of
   MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
   See the GNU General Public License for more details.

   You should have received a copy of the GNU General Public License
   along with node-bible-sync. See the file COPYING.
   If not, see <http://www.gnu.org/licenses/>. */

#include "biblesync_session.hpp"

#include <algorithm>
#include <chrono>
#include <utility>
#include <biblesync.hh>
#undef min

std::mutex BibleSyncSession::activeMutex_;
BibleSyncSession *BibleSyncSession::active_ = nullptr;
thread_local BibleSyncSession *BibleSyncSession::current_ = nullptr;
thread_local int node_bible_sync_uuid_error = 0;

static bool packetFits(const std::string& application, const std::string& version,
                       const std::string& user, const std::string& passphrase, const std::string& device,
                       const std::string& bible, const std::string& reference,
                       const std::string& alternate, const std::string& group,
                       const std::string& domain)
{
    const std::pair<std::string, std::string> fields[] = {
        {BSP_APP_NAME, application}, {BSP_APP_VERSION, version},
        {BSP_APP_INSTANCE_UUID, std::string(36, '0')}, {BSP_APP_OS, BSP_OS},
        {BSP_APP_DEVICE, device}, {BSP_APP_USER, user}, {BSP_MSG_PASSPHRASE, passphrase},
        {BSP_MSG_SYNC_BIBLEABBREV, bible}, {BSP_MSG_SYNC_DOMAIN, domain},
        {BSP_MSG_SYNC_GROUP, group}, {BSP_MSG_SYNC_ALTVERSE, alternate},
        {BSP_MSG_SYNC_VERSE, reference}
    };
    size_t size = 0;
    for (const auto& field : fields) size += field.first.size() + field.second.size() + 2;
    return size <= BSP_MAX_PAYLOAD;
}

Napi::Object BibleSyncSession::Init(Napi::Env env, Napi::Object exports)
{
    Napi::Function constructor = DefineClass(env, "BibleSyncSession", {
        InstanceMethod("start", &BibleSyncSession::Start),
        InstanceMethod("enqueue", &BibleSyncSession::Enqueue)
    });
    exports.Set("BibleSyncSession", constructor);
    return exports;
}

BibleSyncSession::BibleSyncSession(const Napi::CallbackInfo& info)
    : Napi::ObjectWrap<BibleSyncSession>(info)
{
    Napi::Env env = info.Env();
    if (info.Length() != 2 || !info[0].IsObject() || !info[1].IsFunction()) {
        Napi::TypeError::New(env, "BibleSyncSession requires options and a callback").ThrowAsJavaScriptException();
        return;
    }
    Napi::Object options = info[0].As<Napi::Object>();
    if (!options.Get("application").IsString() || !options.Get("version").IsString() ||
        !options.Get("user").IsString() || !options.Get("passphrase").IsString()) {
        Napi::TypeError::New(env, "BibleSync identification fields must be strings").ThrowAsJavaScriptException();
        return;
    }
    application_ = options.Get("application").As<Napi::String>().Utf8Value();
    version_ = options.Get("version").As<Napi::String>().Utf8Value();
    user_ = options.Get("user").As<Napi::String>().Utf8Value();
    passphrase_ = options.Get("passphrase").As<Napi::String>().Utf8Value();
    callback_ = Napi::Persistent(info[1].As<Napi::Function>());
    callback_.Unref();
    if (napi_add_env_cleanup_hook(env, Cleanup, this) != napi_ok) {
        Napi::Error::New(env, "Unable to register BibleSync environment cleanup").ThrowAsJavaScriptException();
        return;
    }
    cleanupRegistered_ = true;
}

BibleSyncSession::~BibleSyncSession()
{
    if (cleanupRegistered_ && !cleanupCalled_) napi_remove_env_cleanup_hook(Env(), Cleanup, this);
    Shutdown();
}

void BibleSyncSession::Cleanup(void *data)
{
    BibleSyncSession *session = static_cast<BibleSyncSession *>(data);
    session->cleanupCalled_ = true;
    session->Shutdown();
}

void BibleSyncSession::Shutdown()
{
    {
        std::lock_guard<std::mutex> lock(mutex_);
        closing_ = true;
    }
    wake_.notify_one();
    if (thread_.joinable()) thread_.join();
}

Napi::Value BibleSyncSession::Start(const Napi::CallbackInfo& info)
{
    Napi::Env env = info.Env();
    if (info.Length() != 2 || !info[0].IsString() || !info[1].IsString()) {
        Napi::TypeError::New(env, "start requires a command ID and mode").ThrowAsJavaScriptException();
        return env.Undefined();
    }
    const std::string mode = info[1].As<Napi::String>().Utf8Value();
    if (mode != "personal" && mode != "speaker" && mode != "audience") {
        Napi::TypeError::New(env, "Invalid BibleSync mode").ThrowAsJavaScriptException();
        return env.Undefined();
    }
    {
        std::lock_guard<std::mutex> lock(activeMutex_);
        if (active_) {
            Napi::Error::New(env, "A BibleSync session is already active").ThrowAsJavaScriptException();
            return env.Undefined();
        }
    }
    if (thread_.joinable()) thread_.join();
    {
        std::lock_guard<std::mutex> lock(activeMutex_);
        if (active_) {
            Napi::Error::New(env, "A BibleSync session is already active").ThrowAsJavaScriptException();
            return env.Undefined();
        }
        active_ = this;
    }
    {
        std::lock_guard<std::mutex> lock(mutex_);
        closing_ = false;
        commands_.clear();
    }
    overflow_ = false;
    suppressEvents_ = false;
    fatalError_.clear();
    pending_.reset(new std::atomic<unsigned>(0));
    tsfn_ = Napi::ThreadSafeFunction::New(env, callback_.Value(), "BibleSync events", 0, 1);
    if (static_cast<napi_threadsafe_function>(tsfn_) == nullptr) {
        std::lock_guard<std::mutex> lock(activeMutex_);
        active_ = nullptr;
        return env.Undefined();
    }
    thread_ = std::thread(&BibleSyncSession::Run, this,
                          info[0].As<Napi::String>().Utf8Value(), mode);
    return env.Undefined();
}

Napi::Value BibleSyncSession::Enqueue(const Napi::CallbackInfo& info)
{
    Napi::Env env = info.Env();
    if (info.Length() != 3 || !info[0].IsString() || !info[1].IsString() || !info[2].IsObject()) {
        Napi::TypeError::New(env, "enqueue requires an ID, command and arguments").ThrowAsJavaScriptException();
        return env.Undefined();
    }
    Command command;
    command.id = info[0].As<Napi::String>().Utf8Value();
    command.type = info[1].As<Napi::String>().Utf8Value();
    Napi::Object args = info[2].As<Napi::Object>();
    if (command.type == "listen") {
        if (!args.Get("speakerId").IsString() || !args.Get("listening").IsBoolean()) {
            Napi::TypeError::New(env, "listen requires a speaker ID and boolean").ThrowAsJavaScriptException();
            return env.Undefined();
        }
        command.speakerId = args.Get("speakerId").As<Napi::String>().Utf8Value();
        command.listening = args.Get("listening").As<Napi::Boolean>().Value();
    } else if (command.type == "send") {
        if (!args.Get("bible").IsString() || !args.Get("reference").IsString() ||
            !args.Get("alternateReference").IsString() || !args.Get("group").IsString() ||
            !args.Get("domain").IsString()) {
            Napi::TypeError::New(env, "send requires string navigation fields").ThrowAsJavaScriptException();
            return env.Undefined();
        }
        command.bible = args.Get("bible").As<Napi::String>().Utf8Value();
        command.reference = args.Get("reference").As<Napi::String>().Utf8Value();
        command.alternateReference = args.Get("alternateReference").As<Napi::String>().Utf8Value();
        command.group = args.Get("group").As<Napi::String>().Utf8Value();
        command.domain = args.Get("domain").As<Napi::String>().Utf8Value();
    } else if (command.type != "stop") {
        Napi::Error::New(env, "Unknown BibleSync command").ThrowAsJavaScriptException();
        return env.Undefined();
    }
    {
        std::lock_guard<std::mutex> lock(activeMutex_);
        if (active_ != this) {
            Napi::Error::New(env, "BibleSync session is not running").ThrowAsJavaScriptException();
            return env.Undefined();
        }
    }
    {
        std::lock_guard<std::mutex> lock(mutex_);
        if (closing_ || (commands_.size() >= 128 && command.type != "stop")) {
            Napi::Error::New(env, "BibleSync is stopping or its command queue is full").ThrowAsJavaScriptException();
            return env.Undefined();
        }
        commands_.push_back(command);
        if (command.type == "stop") closing_ = true;
    }
    wake_.notify_one();
    return env.Undefined();
}

void BibleSyncSession::Emit(Message message, bool countEvent)
{
    if (countEvent && pending_->fetch_add(1) >= 256) {
        pending_->fetch_sub(1);
        if (!overflow_) {
            overflow_ = true;
            fatalError_ = "BibleSync event queue overflow; session stopped";
        }
        return;
    }
    message.counted = countEvent;
    message.pending = pending_;
    Message *data = new Message(std::move(message));
    napi_status status = tsfn_.NonBlockingCall(data, [](Napi::Env env, Napi::Function callback, Message *event) {
        std::unique_ptr<Message> holder(event);
        if (event->counted) event->pending->fetch_sub(1);
        if (static_cast<napi_env>(env) == nullptr) return;
        Napi::Object object = Napi::Object::New(env);
        object.Set("type", event->type);
        object.Set("id", event->id);
        object.Set("error", event->error);
        object.Set("speakerId", event->speakerId);
        object.Set("bible", event->bible);
        object.Set("reference", event->reference);
        object.Set("alternateReference", event->alternateReference);
        object.Set("group", event->group);
        object.Set("domain", event->domain);
        object.Set("user", event->user);
        object.Set("address", event->address);
        object.Set("application", event->application);
        object.Set("device", event->device);
        object.Set("listening", event->listening);
        callback.Call({object});
    });
    if (status != napi_ok) {
        if (data->counted) data->pending->fetch_sub(1);
        delete data;
    }
}

void BibleSyncSession::Callback(char cmd, std::string speakerId, std::string bible,
                                std::string ref, std::string alt, std::string group,
                                std::string domain, std::string info, std::string dump)
{
    if (current_) current_->OnEvent(cmd, speakerId, bible, ref, alt, group, domain, info, dump);
}

void BibleSyncSession::OnEvent(char cmd, const std::string& speakerId, const std::string& bible,
                               const std::string& ref, const std::string& alt,
                               const std::string& group, const std::string& domain,
                               const std::string& info, const std::string& dump)
{
    if (suppressEvents_) return;
    if (cmd == 'E' && starting_) {
        startupError_ = info + (dump.empty() ? "" : ": " + dump);
        return;
    }
    Message event;
    event.speakerId = speakerId;
    if (cmd == 'S') {
        sync_->listenToSpeaker(false, speakerId);
        speakers_[speakerId] = false;
        event.type = "speaker";
        event.user = bible;
        event.address = ref;
        event.application = group;
        event.device = domain;
    } else if (cmd == 'D') {
        speakers_.erase(speakerId);
        event.type = "speakerRemoved";
    } else if (cmd == 'N') {
        event.type = "navigation";
        event.bible = bible;
        event.reference = ref;
        event.alternateReference = alt;
        event.group = group;
        event.domain = domain;
    } else if (cmd == 'A') {
        event.type = "presence";
        event.user = bible;
        event.address = ref;
        event.application = group;
        event.device = domain;
    } else if (cmd == 'E') {
        event.type = "error";
        event.error = info;
    } else if (cmd == 'M') {
        event.type = "diagnostic";
        event.error = info;
    } else {
        return;
    }
    Emit(std::move(event));
}

void BibleSyncSession::Run(std::string id, std::string mode)
{
    current_ = this;
    BibleSync sync(application_, version_, user_);
    sync_ = &sync;
    starting_ = true;
    startupError_.clear();
    BibleSync_mode nativeMode = mode == "personal" ? BSP_MODE_PERSONAL
        : mode == "speaker" ? BSP_MODE_SPEAKER : BSP_MODE_AUDIENCE;
    if (node_bible_sync_uuid_error != 0) {
        startupError_ = "BibleSync could not generate a secure UUID (error "
            + std::to_string(node_bible_sync_uuid_error) + ")";
    } else
    if (!packetFits(application_, version_, user_, passphrase_, sync.getDevice(), "KJV", "Gen.1.1", "", "1", "BIBLE-VERSE")) {
        startupError_ = "BibleSync identity exceeds the packet size limit";
    } else {
        sync.setMode(nativeMode, Callback, passphrase_);
    }
    starting_ = false;
    Message result;
    result.type = "result";
    result.id = id;
    result.error = startupError_;
    if (result.error.empty() && sync.getMode() != nativeMode) result.error = "BibleSync failed to start";
    bool started = result.error.empty();
    if (!started) {
        std::lock_guard<std::mutex> lock(activeMutex_);
        active_ = nullptr;
    }
    Emit(std::move(result), false);

    using Clock = std::chrono::steady_clock;
    const auto packetInterval = std::chrono::milliseconds(100);
    const auto maintenanceInterval = std::chrono::seconds(1);
    auto nextPacket = Clock::now() + packetInterval;
    auto nextMaintenance = Clock::now() + maintenanceInterval;
    while (started && !overflow_) {
        Command command;
        bool haveCommand = false;
        {
            std::unique_lock<std::mutex> lock(mutex_);
            wake_.wait_until(lock, std::min(nextPacket, nextMaintenance),
                             [this] { return closing_ || !commands_.empty(); });
            if (!commands_.empty()) {
                command = std::move(commands_.front());
                commands_.pop_front();
                haveCommand = true;
            } else if (closing_) {
                break;
            }
        }
        if (haveCommand) {
            Message response;
            response.type = "result";
            response.id = command.id;
            if (command.type == "stop") {
                suppressEvents_ = true;
                sync.setMode(BSP_MODE_DISABLE);
                speakers_.clear();
                {
                    std::lock_guard<std::mutex> lock(activeMutex_);
                    active_ = nullptr;
                }
                Emit(std::move(response), false);
                started = false;
                break;
            } else if (command.type == "listen") {
                auto speaker = speakers_.find(command.speakerId);
                if (mode == "speaker") response.error = "Speaker mode cannot listen to navigation";
                else if (speaker == speakers_.end()) response.error = "Unknown or expired BibleSync speaker";
                else {
                    sync.listenToSpeaker(command.listening, command.speakerId);
                    speaker->second = command.listening;
                }
            } else if (command.type == "send") {
                if (mode == "audience") response.error = "Audience mode cannot send navigation";
                else if (!packetFits(application_, version_, user_, passphrase_, sync.getDevice(), command.bible,
                                     command.reference, command.alternateReference,
                                     command.group, command.domain)) {
                    response.error = "BibleSync navigation exceeds the packet size limit";
                }
                else {
                    BibleSync_xmit_status status = sync.Transmit(command.bible, command.reference,
                        command.alternateReference, command.group, command.domain);
                    if (status != BSP_XMIT_OK) response.error = "BibleSync transmission failed (status "
                        + std::to_string(static_cast<int>(status)) + ")";
                    if (sync.getMode() == BSP_MODE_DISABLE) {
                        fatalError_ = "BibleSync stopped after a network failure";
                        overflow_ = true;
                    }
                }
            }
            Emit(std::move(response), false);
        }
        auto now = Clock::now();
        if (!overflow_ && (now >= nextPacket || now >= nextMaintenance)) {
            const bool maintenanceDue = now >= nextMaintenance;
            if (maintenanceDue) {
                BibleSync::Receive(&sync);
            } else {
                BibleSync::ReceivePackets(&sync);
            }
            if (sync.getMode() == BSP_MODE_DISABLE) {
                fatalError_ = "BibleSync stopped after a network failure";
                overflow_ = true;
            }
            now = Clock::now();
            if (maintenanceDue) {
                nextMaintenance += maintenanceInterval;
                if (nextMaintenance <= now) nextMaintenance = now + maintenanceInterval;
            }
            if (nextPacket <= now) {
                nextPacket += packetInterval;
                if (nextPacket <= now) nextPacket = now + packetInterval;
            }
        }
    }
    {
        std::lock_guard<std::mutex> lock(mutex_);
        closing_ = true;
        for (const Command& command : commands_) {
            Message response;
            response.type = "result";
            response.id = command.id;
            response.error = "BibleSync session stopped";
            Emit(std::move(response), false);
        }
        commands_.clear();
    }
    suppressEvents_ = true;
    sync.setMode(BSP_MODE_DISABLE);
    speakers_.clear();
    sync_ = nullptr;
    {
        std::lock_guard<std::mutex> lock(activeMutex_);
        if (active_ == this) active_ = nullptr;
    }
    if (!fatalError_.empty()) {
        Message fatal;
        fatal.type = "fatal";
        fatal.error = fatalError_;
        Emit(std::move(fatal), false);
    }
    current_ = nullptr;
    tsfn_.Release();
}
