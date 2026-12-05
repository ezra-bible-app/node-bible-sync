/* This file is part of node-bible-sync, licensed under GPL-2.0-or-later. */

#include <chrono>
#include <iostream>
#include <string>
#include <thread>
#include <biblesync.hh>
#undef min

thread_local int node_bible_sync_uuid_error = 0;
static int discovered = 0;
static int removed = 0;
static int navigation = 0;
static int errors = 0;
static std::string speakerId;

static void audienceEvent(char cmd, std::string id, std::string, std::string,
                          std::string, std::string, std::string, std::string, std::string)
{
    if (cmd == 'S') { ++discovered; speakerId = id; }
    if (cmd == 'D') ++removed;
    if (cmd == 'N') ++navigation;
    if (cmd == 'E') ++errors;
}

static void speakerEvent(char cmd, std::string, std::string, std::string,
                         std::string, std::string, std::string, std::string, std::string)
{
    if (cmd == 'E') ++errors;
}

static bool check(bool condition, const char *message)
{
    if (!condition) std::cerr << message << std::endl;
    return condition;
}

int main()
{
    const std::string passphrase = "packet-timer-test";
    BibleSync audience("timer test", "1", "audience");
    BibleSync speaker("timer test", "1", "speaker");
    if (!check(audience.setMode(BSP_MODE_AUDIENCE, audienceEvent, passphrase) == BSP_MODE_AUDIENCE,
               "audience startup failed") ||
        !check(speaker.setMode(BSP_MODE_SPEAKER, speakerEvent, passphrase) == BSP_MODE_SPEAKER,
               "speaker startup failed")) return 1;
    for (int i = 0; i < 100 && discovered == 0; ++i) {
        BibleSync::ReceivePackets(&audience);
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    if (!check(discovered == 1, "initial beacon not discovered")) return 1;

    for (int i = 0; i < 29; ++i) BibleSync::Receive(&audience);
    for (int i = 0; i < 1000; ++i) {
        BibleSync::ReceivePackets(&speaker);
        BibleSync::ReceivePackets(&audience);
    }
    if (!check(removed == 0, "packet polls aged speaker")) return 1;
    BibleSync::Receive(&audience);
    if (!check(removed == 1, "speaker did not expire after 30 maintenance calls")) return 1;
    for (int i = 0; i < 100; ++i) {
        BibleSync::ReceivePackets(&speaker);
        BibleSync::ReceivePackets(&audience);
    }
    if (!check(discovered == 1, "packet polls transmitted a beacon")) return 1;
    for (int i = 0; i < 9; ++i) BibleSync::Receive(&speaker);
    BibleSync::ReceivePackets(&audience);
    if (!check(discovered == 1, "beacon transmitted before tenth maintenance call")) return 1;
    BibleSync::Receive(&speaker);
    for (int i = 0; i < 100 && discovered == 1; ++i) {
        BibleSync::ReceivePackets(&audience);
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    if (!check(discovered == 2, "tenth maintenance call did not transmit beacon")) return 1;

    audience.listenToSpeaker(true, speakerId);
    for (int i = 0; i < 100; ++i) {
        if (!check(speaker.Transmit("KJV", "John.3.16") == BSP_XMIT_OK, "send failed")) return 1;
    }
    BibleSync::ReceivePackets(&audience);
    if (!check(navigation > 0 && navigation <= 64, "receive batch is not bounded")) return 1;
    for (int i = 0; i < 10 && navigation < 100; ++i) BibleSync::ReceivePackets(&audience);
    if (!check(navigation == 100, "receive batch did not drain queued navigation")) return 1;
    if (!check(errors == 0, "unexpected network error")) return 1;
    audience.setMode(BSP_MODE_DISABLE);
    speaker.setMode(BSP_MODE_DISABLE);
    std::cout << "packet-only timers and bounded batch verified" << std::endl;
    return 0;
}
