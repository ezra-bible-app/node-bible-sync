#ifndef NODE_BIBLE_SYNC_UNISTD_H
#define NODE_BIBLE_SYNC_UNISTD_H

#ifdef _WIN32
#include <winsock2.h>
#define close closesocket
#else
#include_next <unistd.h>
#endif

#endif
