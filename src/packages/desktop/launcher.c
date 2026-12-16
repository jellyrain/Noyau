#define _GNU_SOURCE
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

static int run(char **args) {
    pid_t child = fork();
    if (child < 0) return 1;
    if (child == 0) {
        execv(args[0], args);
        perror(args[0]);
        _exit(1);
    }
    int status;
    while (waitpid(child, &status, 0) < 0) if (errno != EINTR) return 1;
    return WIFEXITED(status) ? WEXITSTATUS(status) : 1;
}

int main(int argc, char **argv) {
    char *root = realpath("/proc/self/exe", NULL);
    if (!root) return 1;
    char *product = strrchr(root, '/');
    *product++ = 0;
#ifndef PORTABLE
    const char *config = getenv("XDG_CONFIG_HOME");
    const char *home = getenv("HOME");
    if (!home) return 1;
#endif
    char *installation, *request, *sandbox;
    char *args[argc + 4];
    int count = 1;
    for (int i = 1; i < argc; i++) if (strncmp(argv[i], "--noyau-", 8)) args[count++] = argv[i];
#ifdef PORTABLE
    if (asprintf(&installation, "%s", root) < 0 ||
#else
    if (asprintf(&installation, "%s%s/noyau/desktop%s", config && *config ? config : home,
            config && *config ? "" : "/.config", root) < 0 ||
#endif
        asprintf(&request, "%s/.noyau-%d", installation, getpid()) < 0 ||
        asprintf(&args[count++], "--noyau-installation=%s", installation) < 0 ||
        asprintf(&args[count++], "--noyau-request=%s", request) < 0 ||
        asprintf(&args[0], "%s/current/%s", access(installation, F_OK) ? root : installation, product) < 0)
        return 1;
    // Chromium 按空格拆分沙箱命令，直接使用管理员安装的助手路径。
#ifdef PORTABLE
    if (asprintf(&sandbox, "%s/chrome-sandbox", root) < 0) return 1;
#else
    if (asprintf(&sandbox, "%s/current/chrome-sandbox", root) < 0) return 1;
#endif
    if (setenv("CHROME_DEVEL_SANDBOX", sandbox, 1) != 0 || access(request, F_OK) == 0) return 1;
    args[count] = NULL;
    int code = run(args);
    args[count] = "--noyau-worker";
    args[count + 1] = NULL;
    if (asprintf(&args[0], "%s/current/%s", installation, product) < 0) return 1;
    while (code == 0 && access(request, F_OK) == 0) code = run(args);
    unlink(request);
    return code;
}
