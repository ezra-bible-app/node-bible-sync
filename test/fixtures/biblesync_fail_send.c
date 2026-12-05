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

#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <stddef.h>
#include <stdlib.h>
#include <sys/socket.h>
#include <unistd.h>

int bind(int fd, const struct sockaddr *address, socklen_t address_length)
{
    if (getenv("BIBLESYNC_FAIL_BIND")) {
        errno = EADDRINUSE;
        return -1;
    }
    typedef int (*bind_fn)(int, const struct sockaddr *, socklen_t);
    bind_fn real_bind = (bind_fn)dlsym(RTLD_NEXT, "bind");
    if (!real_bind) {
        errno = ENOSYS;
        return -1;
    }
    return real_bind(fd, address, address_length);
}

ssize_t sendto(int fd, const void *buffer, size_t length, int flags,
               const struct sockaddr *address, socklen_t address_length)
{
    static int calls;
    if (getenv("BIBLESYNC_FAIL_BIND")) {
        const char message[] = "unexpected sendto after bind failure\n";
        (void)write(STDERR_FILENO, message, sizeof(message) - 1);
    }
    if (++calls == 3) {
        errno = ENETUNREACH;
        return -1;
    }
    typedef ssize_t (*sendto_fn)(int, const void *, size_t, int, const struct sockaddr *, socklen_t);
    sendto_fn real_sendto = (sendto_fn)dlsym(RTLD_NEXT, "sendto");
    if (!real_sendto) {
        errno = ENOSYS;
        return -1;
    }
    return real_sendto(fd, buffer, length, flags, address, address_length);
}
