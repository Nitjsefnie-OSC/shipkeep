// probe: what a Caddy reload does to connections opened before it.
package main

import (
	"bufio"
	"bytes"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

func load(i int) {
	cfg := fmt.Sprintf(`{"admin":{"listen":"127.0.0.1:2019"},"apps":{"http":{"servers":{"s":{"listen":[":8080"],"automatic_https":{"disable":true},"routes":[{"handle":[{"handler":"static_response","body":"v%d"}]}]}}}}}`, i)
	r, err := http.Post("http://127.0.0.1:2019/load", "application/json", bytes.NewReader([]byte(cfg)))
	if err != nil {
		panic(err)
	}
	b, _ := io.ReadAll(r.Body)
	r.Body.Close()
	if r.StatusCode != 200 {
		panic(string(b))
	}
}

func ask(c net.Conn) string {
	c.SetDeadline(time.Now().Add(10 * time.Second))
	if _, err := io.WriteString(c, "GET / HTTP/1.1\r\nHost: x\r\n\r\n"); err != nil {
		return "write: " + kind(err)
	}
	r, err := http.ReadResponse(bufio.NewReader(c), nil)
	if err != nil {
		return "read: " + kind(err)
	}
	b, _ := io.ReadAll(r.Body)
	return "answer " + string(b)
}

func kind(err error) string {
	switch {
	case errors.Is(err, io.EOF), errors.Is(err, io.ErrUnexpectedEOF):
		return "EOF"
	case errors.Is(err, syscall.ECONNRESET):
		return "RST"
	}
	return err.Error()
}

func dial() net.Conn {
	c, err := net.Dial("tcp", "127.0.0.1:8080")
	if err != nil {
		panic(err)
	}
	return c
}

func main() {
	load(0)
	time.Sleep(200 * time.Millisecond)
	// 1. A connection opened before the load, whose first request comes after it.
	for _, wait := range []time.Duration{0, 100 * time.Millisecond, time.Second} {
		got := map[string]int{}
		for i := 1; i <= 20; i++ {
			c := dial()
			time.Sleep(20 * time.Millisecond) // accepted by now
			load(i)
			time.Sleep(wait)
			got[ask(c)[:9]]++
			c.Close()
		}
		fmt.Printf("connected before the load, asked %v after it: %v\n", wait, got)
	}
	// 2. A new connection for each request under load.
	for _, loads := range []int{0, 100} {
		var stop atomic.Bool
		var mu sync.Mutex
		got := map[string]int{}
		var wg sync.WaitGroup
		for range 8 {
			wg.Go(func() {
				for !stop.Load() {
					c, err := net.Dial("tcp", "127.0.0.1:8080")
					a := "dial"
					if err == nil {
						a = ask(c)
						c.Close()
					}
					if a[0] == 'a' {
						a = "answer"
					}
					mu.Lock()
					got[a]++
					mu.Unlock()
				}
			})
		}
		if loads == 0 {
			time.Sleep(3 * time.Second)
		}
		for i := range loads {
			load(1000 + i)
			time.Sleep(50 * time.Millisecond)
		}
		stop.Store(true)
		wg.Wait()
		fmt.Printf("a new connection for each request, %d loads: %v\n", loads, got)
	}
	if len(os.Args) > 1 {
		return
	}
}
