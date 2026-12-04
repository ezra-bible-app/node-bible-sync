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
