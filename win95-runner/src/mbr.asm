; Minimal master boot record for the runner's pre-formatted disks.
; Loads the active partition's boot sector to 0:7C00 and jumps to it with
; DL = boot drive and DS:SI -> partition entry, like the classic DOS MBR.
; Build: nasm -f bin mbr.asm -o mbr.bin  (bytes are embedded in fatdisk.ts)
bits 16
org 0x600

start:
    cli
    xor ax, ax
    mov ss, ax
    mov sp, 0x7c00
    mov ds, ax
    mov es, ax
    sti
    mov si, 0x7c00              ; relocate ourselves out of the way
    mov di, 0x600
    mov cx, 256
    cld
    rep movsw
    jmp 0:relocated

relocated:
    mov si, 0x600 + 446         ; partition table
    mov cx, 4
.find:
    test byte [si], 0x80
    jnz .found
    add si, 16
    loop .find
    jmp fail                    ; no active partition

.found:
    mov bp, 5                   ; retries
.read:
    mov dh, [si + 1]            ; start head
    mov cx, [si + 2]            ; start sector / cylinder
    mov bx, 0x7c00
    mov ax, 0x0201              ; read 1 sector
    int 0x13
    jnc .loaded
    xor ax, ax                  ; reset disk and retry
    int 0x13
    dec bp
    jnz .read
    jmp fail

.loaded:
    cmp word [0x7dfe], 0xaa55
    jne fail
    jmp 0:0x7c00

fail:
    int 0x18                    ; let the BIOS try the next boot device
    hlt
    jmp fail

    times 440 - ($ - $$) db 0
