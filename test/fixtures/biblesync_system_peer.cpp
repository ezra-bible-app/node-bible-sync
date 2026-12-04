#include <iostream>
#include <string>
#include <sys/select.h>
#include <unistd.h>
#include <biblesync.hh>
#undef min

static void onEvent(char command, std::string, std::string bible, std::string reference,
                    std::string alternate, std::string group, std::string domain,
                    std::string, std::string)
{
    if (command == 'S') std::cout << "speaker" << std::endl;
    if (command == 'N')
        std::cout << "navigation|" << bible << "|" << reference << "|"
                  << alternate << "|" << group << "|" << domain << std::endl;
}

int main(int argc, char **argv)
{
    if (argc != 2 && argc != 3) return 2;
    BibleSync sync("Xiphos system library test", "1", "system-peer");
    BibleSync_mode mode = argc == 3 && std::string(argv[2]) == "audience"
        ? BSP_MODE_AUDIENCE : BSP_MODE_SPEAKER;
    if (sync.setMode(mode, onEvent, argv[1]) != mode) return 1;
    std::cout << "ready" << std::endl;
    for (;;) {
        fd_set readSet;
        FD_ZERO(&readSet);
        FD_SET(STDIN_FILENO, &readSet);
        struct timeval timeout = {1, 0};
        int ready = select(STDIN_FILENO + 1, &readSet, nullptr, nullptr, &timeout);
        if (ready < 0) return 1;
        if (ready > 0) {
            std::string command;
            if (!std::getline(std::cin, command) || command == "stop") break;
            if (command == "send") {
                if (sync.Transmit("KJV", "John.3.16", "", "1", "BIBLE-VERSE") != BSP_XMIT_OK) return 1;
                std::cout << "sent" << std::endl;
            }
        }
        BibleSync::Receive(&sync);
    }
    sync.setMode(BSP_MODE_DISABLE);
}
