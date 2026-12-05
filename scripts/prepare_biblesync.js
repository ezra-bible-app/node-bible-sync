#!/usr/bin/env node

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

const fs = require('fs');
const path = require('path');
const { fetchBibleSync } = require('./fetch_biblesync');

const output = process.argv[2];
if (!output) throw new Error('BibleSync generated source path is required');
fetchBibleSync();

const sourcePath = path.join(__dirname, '..', 'biblesync', 'src', 'biblesync.cc');
let source = fs.readFileSync(sourcePath, 'utf8').replace(/\r\n/g, '\n');
const headerPath = path.join(__dirname, '..', 'biblesync', 'include', 'biblesync.hh');
let header = fs.readFileSync(headerPath, 'utf8').replace(/\r\n/g, '\n');

function replaceOnce(from, to) {
  const first = source.indexOf(from);
  if (first < 0 || source.indexOf(from, first + from.length) !== -1) {
    throw new Error(`Unexpected BibleSync 2.2.0 source; cannot apply portability change: ${from.slice(0, 60)}`);
  }
  source = source.slice(0, first) + to + source.slice(first + from.length);
}

function replaceHeaderOnce(from, to) {
  const first = header.indexOf(from);
  if (first < 0 || header.indexOf(from, first + from.length) !== -1) {
    throw new Error(`Unexpected BibleSync 2.2.0 header; cannot apply change: ${from.slice(0, 60)}`);
  }
  header = header.slice(0, first) + to + header.slice(first + from.length);
}

// Avoid std::bind being selected instead of the socket function by libc++.
replaceOnce('if (bind(server_fd, (struct sockaddr*)&server,',
  'if (::bind(server_fd, (struct sockaddr*)&server,');

// Make the intentional assignment and validated array index explicit.
replaceOnce("chase = strchr(chase, '\\n'); ++chase)",
  "(chase = strchr(chase, '\\n')); ++chase)");
replaceOnce('outbound_fill_count[message_type]', 'outbound_fill_count[static_cast<int>(message_type)]');

// Report failures of Windows UUID generation rather than using an invalid UUID.
replaceOnce('#include <biblesync.hh>', '#include <biblesync.hh>\nextern thread_local int node_bible_sync_uuid_error;');
replaceOnce('    UuidCreate(&u);', `    RPC_STATUS status = UuidCreate(&u);
    node_bible_sync_uuid_error = (status == RPC_S_OK || status == RPC_S_UUID_LOCAL_ONLY) ? 0 : status;`);

// Balance Winsock initialization and close the interface-discovery socket.
replaceOnce('    server_fd = client_fd = -1;\n\n    // internal shutdown.',
  `    server_fd = client_fd = -1;
#ifdef WIN32
    if (winsock_initialized) {
        WSACleanup();
        winsock_initialized = false;
    }
#endif

    // internal shutdown.`);
replaceOnce('    SOCKET sd = WSASocket(AF_INET, SOCK_DGRAM, 0, 0, 0, 0);',
  '    winsock_initialized = true;\n    SOCKET sd = WSASocket(AF_INET, SOCK_DGRAM, 0, 0, 0, 0);');
replaceOnce(`\t== SOCKET_ERROR) {
\treturn;
    }

    int nNumInterfaces`, `\t== SOCKET_ERROR) {
\tclosesocket(sd);
\treturn;
    }

    int nNumInterfaces`);
replaceOnce(`    return;
}
#endif /* WIN32 */`, `    closesocket(sd);
    return;
}
#endif /* WIN32 */`);

// Bound one receive batch so a busy network cannot prevent shutdown forever.
replaceOnce('while ((recv_size = InitSelectRead(dump, &source, &bsp)) > 0)',
  'for (unsigned packets = 0; packets < 64 && (recv_size = InitSelectRead(dump, &source, &bsp)) > 0; ++packets)');

// Keep upstream Receive() maintenance semantics, while allowing packet-only polls.
replaceOnce('return ((BibleSync *)myself)->ReceiveInternal();',
  `return ((BibleSync *)myself)->ReceiveInternal(true);
}

int BibleSync::ReceivePackets(void *myself)
{
    return ((BibleSync *)myself)->ReceiveInternal(false);`);
replaceOnce('int BibleSync::ReceiveInternal()', 'int BibleSync::ReceiveInternal(bool maintenance)');
replaceOnce(`    // beacon-related tasks: others' aging and sending our beacon.
    ageSpeakers();`, `    if (!maintenance)
        return TRUE;

    // beacon-related tasks: others' aging and sending our beacon.
    ageSpeakers();`);

// Do not announce a session when socket setup or the initial beacon failed.
replaceOnce('if ((mode == BSP_MODE_PERSONAL) || (mode == BSP_MODE_SPEAKER))\n\t{\n\t    TransmitInternal(BSP_BEACON);',
  'if (ok_so_far && ((mode == BSP_MODE_PERSONAL) || (mode == BSP_MODE_SPEAKER)))\n\t{\n\t    TransmitInternal(BSP_BEACON);');
replaceOnce('if (retval == "")\n\t    TransmitInternal(BSP_ANNOUNCE);',
  'if (retval == "" && mode != BSP_MODE_DISABLE)\n\t    TransmitInternal(BSP_ANNOUNCE);');

// socklen_t differs between Android ABIs.
replaceOnce(`#ifndef WIN32
    // yes, really:
    // linux insists on unsigned int, win32 insists on int.
    // each complains bitterly of invalid conversion if wrongly used.
    unsigned
#endif
    int source_length = sizeof(*source);`, `#ifndef WIN32
    socklen_t source_length = sizeof(*source);
#else
    int source_length = sizeof(*source);
#endif`);

// Mobile systems do not reliably expose /proc/net/route or shell utilities.
const begin = source.indexOf('#ifndef WIN32\n\n#ifdef linux\n\n// in order to do multicast setup');
const endMarker = '#endif /* linux */\n\n#else\t/* WIN32 */';
const end = source.indexOf(endMarker, begin);
if (begin < 0 || end < 0) throw new Error('Unexpected BibleSync interface discovery implementation');
source = source.slice(0, begin) + `#ifndef WIN32
#include <ifaddrs.h>
#include <net/if.h>
#include <sys/ioctl.h>

void BibleSync::InterfaceAddress()
{
    interface_addr.s_addr = htonl(INADDR_LOOPBACK);
    int fd = socket(AF_INET, SOCK_DGRAM, 0);
    if (fd >= 0) {
        struct sockaddr_in destination = {};
        destination.sin_family = AF_INET;
        destination.sin_port = htons(BSP_PORT);
        destination.sin_addr.s_addr = inet_addr(BSP_MULTICAST);
        if (connect(fd, (struct sockaddr *)&destination, sizeof(destination)) == 0) {
            struct sockaddr_in local = {};
            socklen_t length = sizeof(local);
            if (getsockname(fd, (struct sockaddr *)&local, &length) == 0 &&
                local.sin_addr.s_addr != htonl(INADDR_ANY)) {
                interface_addr = local.sin_addr;
            }
        }
        close(fd);
    }
    if (interface_addr.s_addr != htonl(INADDR_LOOPBACK)) return;
#if defined(__ANDROID__) && __ANDROID_API__ < 24
    int probe = socket(AF_INET, SOCK_DGRAM, 0);
    if (probe < 0) return;
    struct ifreq entries[64] = {};
    struct ifconf list = {};
    list.ifc_len = sizeof(entries);
    list.ifc_req = entries;
    if (ioctl(probe, SIOCGIFCONF, &list) == 0) {
        unsigned count = list.ifc_len / sizeof(struct ifreq);
        for (unsigned i = 0; i < count; ++i) {
            struct ifreq flags = entries[i];
            if (entries[i].ifr_addr.sa_family == AF_INET &&
                ioctl(probe, SIOCGIFFLAGS, &flags) == 0 &&
                (flags.ifr_flags & IFF_UP) && (flags.ifr_flags & IFF_MULTICAST) &&
                !(flags.ifr_flags & IFF_LOOPBACK)) {
                interface_addr = ((struct sockaddr_in *)&entries[i].ifr_addr)->sin_addr;
                break;
            }
        }
    }
    close(probe);
#else
    struct ifaddrs *interfaces = NULL;
    if (getifaddrs(&interfaces) != 0) return;
    for (struct ifaddrs *item = interfaces; item; item = item->ifa_next) {
        if (item->ifa_addr && item->ifa_addr->sa_family == AF_INET &&
            (item->ifa_flags & IFF_UP) && (item->ifa_flags & IFF_MULTICAST) &&
            !(item->ifa_flags & IFF_LOOPBACK)) {
            interface_addr = ((struct sockaddr_in *)item->ifa_addr)->sin_addr;
            break;
        }
    }
    freeifaddrs(interfaces);
#endif
}

` + source.slice(end + '#endif /* linux */\n\n'.length);

const passphraseGetter = '    inline string getPassphrase(void) { return passphrase; };';
replaceHeaderOnce(passphraseGetter, `${passphraseGetter}
    inline string getDevice(void) { return device; };`);
const socketFields = '    int server_fd, client_fd;';
replaceHeaderOnce(socketFields, `${socketFields}
#ifdef WIN32
    bool winsock_initialized = false;
#endif`);
replaceHeaderOnce('    int ReceiveInternal();\t\t// C++ object context.',
  '    int ReceiveInternal(bool maintenance);\t// C++ object context.');
replaceHeaderOnce('    static int Receive(void *myself); // assume C context: poll from timeout.',
  `    static int Receive(void *myself); // assume C context: poll from timeout.
    static int ReceivePackets(void *myself); // drain packets without advancing timers.`);
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, source);
fs.writeFileSync(path.join(path.dirname(output), 'biblesync.hh'), header);
