// A host keeps one MCP connection open per conversation. While it is idle,
// keep just the original PID and descriptors. Never consume a protocol byte.
#include <errno.h>
#include <poll.h>
#include <sys/ioctl.h>
#include <unistd.h>

int main(int argc, char **argv) {
    if (argc != 3 || argv[1][0] != '/' || argv[2][0] != '/') return 1;
    struct pollfd input = { .fd = STDIN_FILENO, .events = POLLIN };
    while (poll(&input, 1, -1) < 0) {
        if (errno != EINTR) return 1;
    }
    int bytes;
    if (!(input.revents & POLLIN) ||
        (ioctl(STDIN_FILENO, FIONREAD, &bytes) == 0 && bytes == 0)) return 0;

    // Only the original, local Node path and MCP script are arguments.
    execv(argv[1], &argv[1]);
    return 1;
}
