/* This file is part of node-bible-sync.

   Copyright (C) 2019 - 2026 Tobias Klein <contact@tklein.info>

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

#ifndef NODE_BIBLE_SYNC_SESSION_HPP
#define NODE_BIBLE_SYNC_SESSION_HPP

#include <napi.h>
#include <atomic>
#include <condition_variable>
#include <deque>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <thread>

class BibleSync;

class BibleSyncSession : public Napi::ObjectWrap<BibleSyncSession> {
public:
    static Napi::Object Init(Napi::Env env, Napi::Object exports);
    explicit BibleSyncSession(const Napi::CallbackInfo& info);
    ~BibleSyncSession();

private:
    struct Message {
        std::string type, id, error, speakerId, bible, reference, alternateReference;
        std::string group, domain, user, address, application, device;
        bool listening = false;
        bool counted = false;
        std::shared_ptr<std::atomic<unsigned>> pending;
    };
    struct Command {
        std::string type, id, speakerId, bible, reference, alternateReference, group, domain;
        bool listening = false;
    };

    Napi::Value Start(const Napi::CallbackInfo& info);
    Napi::Value Enqueue(const Napi::CallbackInfo& info);
    void Run(std::string id, std::string mode);
    void Emit(Message message, bool countEvent = true);
    void OnEvent(char cmd, const std::string& speakerId, const std::string& bible,
                 const std::string& ref, const std::string& alt, const std::string& group,
                 const std::string& domain, const std::string& info, const std::string& dump);
    static void Callback(char cmd, std::string speakerId, std::string bible,
                         std::string ref, std::string alt, std::string group,
                         std::string domain, std::string info, std::string dump);
    static void Cleanup(void *data);
    void Shutdown();

    std::string application_, version_, user_, passphrase_;
    Napi::FunctionReference callback_;
    Napi::ThreadSafeFunction tsfn_;
    std::shared_ptr<std::atomic<unsigned>> pending_{new std::atomic<unsigned>(0)};
    std::thread thread_;
    std::mutex mutex_;
    std::condition_variable wake_;
    std::deque<Command> commands_;
    bool closing_ = false;
    bool cleanupCalled_ = false;
    bool cleanupRegistered_ = false;
    bool starting_ = false;
    bool overflow_ = false;
    bool suppressEvents_ = false;
    std::string startupError_;
    std::string fatalError_;
    BibleSync *sync_ = nullptr;
    std::map<std::string, bool> speakers_;

    static std::mutex activeMutex_;
    static BibleSyncSession *active_;
    static thread_local BibleSyncSession *current_;
};

#endif
