#include <jni.h>
#include <android/log.h>
#include <algorithm>
#include <mutex>
#include <string>
#include <thread>
#include <vector>
#include "llama.h"

#define LOG_TAG "OpenCodeLlama"
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

static std::mutex g_mutex;
static llama_model * g_model = nullptr;
static llama_context * g_context = nullptr;
static llama_sampler * g_sampler = nullptr;
static llama_batch_ext * g_batch = nullptr;
static bool g_backend_initialized = false;

static void release_model() {
    if (g_sampler) { llama_sampler_free(g_sampler); g_sampler = nullptr; }
    if (g_batch) { llama_batch_ext_free(g_batch); g_batch = nullptr; }
    if (g_context) { llama_free(g_context); g_context = nullptr; }
    if (g_model) { llama_model_free(g_model); g_model = nullptr; }
}

static void throw_java(JNIEnv * env, const std::string & message) {
    jclass cls = env->FindClass("java/lang/IllegalStateException");
    if (cls) env->ThrowNew(cls, message.c_str());
}

static bool decode_tokens(const std::vector<llama_token> & tokens) {
    const int32_t batch_limit = 128;
    int32_t position = 0;
    for (size_t offset = 0; offset < tokens.size(); offset += batch_limit) {
        llama_batch_ext_clear(g_batch);
        const size_t count = std::min<size_t>(batch_limit, tokens.size() - offset);
        for (size_t i = 0; i < count; ++i) {
            const int32_t idx = llama_batch_ext_add_token(g_batch, 0, tokens[offset + i]);
            if (idx < 0) return false;
            const llama_pos pos = position++;
            if (!llama_batch_ext_set_pos(g_batch, idx, &pos)) return false;
            if (offset + i == tokens.size() - 1) {
                if (!llama_batch_ext_set_output_logits(g_batch, idx, true)) return false;
            }
        }
        if (llama_process(g_context, LLAMA_PROCESS_TYPE_DECODE, g_batch) != 0) return false;
    }
    return true;
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_opencode_browseragent_LlamaCppRuntime_nativeLoad(JNIEnv * env, jobject, jstring jpath) {
    std::lock_guard<std::mutex> lock(g_mutex);
    const char * path = env->GetStringUTFChars(jpath, nullptr);
    if (!path) return JNI_FALSE;
    if (!g_backend_initialized) {
        llama_backend_init();
        g_backend_initialized = true;
    }
    release_model();
    auto model_params = llama_model_default_params();
    model_params.n_gpu_layers = 0; // CPU-only baseline for broad Android compatibility.
    g_model = llama_model_load_from_file(path, model_params);
    env->ReleaseStringUTFChars(jpath, path);
    if (!g_model) {
        throw_java(env, "مدل GGUF بارگذاری نشد؛ فایل را بررسی کن و حافظه آزاد گوشی را افزایش بده.");
        return JNI_FALSE;
    }

    auto context_params = llama_context_default_params();
    context_params.n_ctx = 2048;
    context_params.n_batch = 256;
    context_params.n_ubatch = 128;
    const int threads = std::max(2, std::min(4, (int) std::thread::hardware_concurrency() - 2));
    context_params.n_threads = threads;
    context_params.n_threads_batch = threads;
    g_context = llama_init_from_model(g_model, context_params);
    if (!g_context) {
        release_model();
        throw_java(env, "ساخت حافظه مدل ناموفق بود؛ احتمالاً RAM آزاد کافی نیست.");
        return JNI_FALSE;
    }
    g_batch = llama_batch_ext_init(g_context);
    auto sampler_params = llama_sampler_chain_default_params();
    g_sampler = llama_sampler_chain_init(sampler_params);
    llama_sampler_chain_add(g_sampler, llama_sampler_init_greedy());
    if (!g_batch || !g_sampler) {
        release_model();
        throw_java(env, "آماده‌سازی موتور GGUF ناموفق بود.");
        return JNI_FALSE;
    }
    return JNI_TRUE;
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_opencode_browseragent_LlamaCppRuntime_nativeGenerate(
    JNIEnv * env, jobject, jstring jprompt, jint max_tokens) {
    std::lock_guard<std::mutex> lock(g_mutex);
    if (!g_model || !g_context || !g_batch || !g_sampler) {
        throw_java(env, "ابتدا فایل مدل GGUF را انتخاب و بارگذاری کن.");
        return nullptr;
    }
    const char * raw = env->GetStringUTFChars(jprompt, nullptr);
    if (!raw) return nullptr;
    const std::string prompt(raw);
    env->ReleaseStringUTFChars(jprompt, raw);

    const auto * vocab = llama_model_get_vocab(g_model);
    std::vector<llama_token> tokens(prompt.size() + 16);
    int32_t token_count = llama_tokenize(vocab, prompt.c_str(), (int32_t) prompt.size(),
                                         tokens.data(), (int32_t) tokens.size(), true, true);
    if (token_count < 0) {
        tokens.resize((size_t)(-token_count));
        token_count = llama_tokenize(vocab, prompt.c_str(), (int32_t) prompt.size(),
                                     tokens.data(), (int32_t) tokens.size(), true, true);
    }
    if (token_count <= 0 || token_count >= (int32_t) llama_n_ctx(g_context) - 16) {
        throw_java(env, "متن صفحه و دستور بیش از ظرفیت مدل است؛ صفحه کوتاه‌تری باز کن.");
        return nullptr;
    }
    tokens.resize((size_t) token_count);
    llama_memory_clear(llama_get_memory(g_context), true);
    llama_sampler_reset(g_sampler);
    if (!decode_tokens(tokens)) {
        throw_java(env, "پردازش ورودی توسط مدل GGUF ناموفق بود.");
        return nullptr;
    }

    std::string output;
    const int limit = std::max(1, std::min(768, (int) max_tokens));
    for (int i = 0; i < limit; ++i) {
        const llama_token token = llama_sampler_sample(g_sampler, g_context, -1);
        llama_sampler_accept(g_sampler, token);
        if (llama_vocab_is_eog(vocab, token)) break;

        char piece[256];
        int32_t piece_size = llama_token_to_piece(vocab, token, piece, sizeof(piece), 0, true);
        if (piece_size < 0) {
            std::vector<char> large((size_t)(-piece_size));
            piece_size = llama_token_to_piece(vocab, token, large.data(), (int32_t) large.size(), 0, true);
            if (piece_size > 0) output.append(large.data(), (size_t) piece_size);
        } else if (piece_size > 0) {
            output.append(piece, (size_t) piece_size);
        }

        llama_batch_ext_clear(g_batch);
        const int32_t idx = llama_batch_ext_add_token(g_batch, 0, token);
        if (idx < 0) break;
        const llama_pos pos = (llama_pos) tokens.size() + i;
        llama_batch_ext_set_pos(g_batch, idx, &pos);
        llama_batch_ext_set_output_logits(g_batch, idx, true);
        if (llama_process(g_context, LLAMA_PROCESS_TYPE_DECODE, g_batch) != 0) break;
    }
    return env->NewStringUTF(output.c_str());
}

extern "C" JNIEXPORT void JNICALL
Java_com_opencode_browseragent_LlamaCppRuntime_nativeUnload(JNIEnv *, jobject) {
    std::lock_guard<std::mutex> lock(g_mutex);
    release_model();
}
