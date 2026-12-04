#ifndef NODE_BIBLE_SYNC_UUID_H
#define NODE_BIBLE_SYNC_UUID_H

#include <errno.h>
#include <fcntl.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

typedef unsigned char uuid_t[16];
extern thread_local int node_bible_sync_uuid_error;

static inline void uuid_generate(uuid_t uuid)
{
    node_bible_sync_uuid_error = 0;
#ifdef __APPLE__
    arc4random_buf(uuid, sizeof(uuid_t));
#else
    int fd = open("/dev/urandom", O_RDONLY);
    if (fd < 0) {
        node_bible_sync_uuid_error = errno;
        memset(uuid, 0, sizeof(uuid_t));
        return;
    }
    size_t received = 0;
    while (received < sizeof(uuid_t)) {
        ssize_t count = read(fd, uuid + received, sizeof(uuid_t) - received);
        if (count < 0 && errno == EINTR) continue;
        if (count <= 0) {
            node_bible_sync_uuid_error = count == 0 ? EIO : errno;
            memset(uuid, 0, sizeof(uuid_t));
            break;
        }
        received += static_cast<size_t>(count);
    }
    close(fd);
    if (node_bible_sync_uuid_error != 0) return;
#endif
    uuid[6] = (uuid[6] & 0x0f) | 0x40;
    uuid[8] = (uuid[8] & 0x3f) | 0x80;
}

#endif
