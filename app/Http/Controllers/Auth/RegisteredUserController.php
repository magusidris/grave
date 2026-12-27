<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Models\MasterIdentityType;
use App\Models\MasterTitle;
use App\Models\User;
use Illuminate\Auth\Events\Registered;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Illuminate\Validation\Rules;
use Illuminate\Validation\ValidationException;
use Inertia\Inertia;
use Inertia\Response;

class RegisteredUserController extends Controller
{
    /**
     * Show the registration page.
     */
    public function create(): Response
    {
        return Inertia::render('auth/Register');
    }

    /**
     * Handle an incoming registration request.
     *
     * @throws ValidationException
     */
    public function store(Request $request): RedirectResponse
    {
        $validated = $request->validate([
            'name' => 'required|string|max:255',
            'email' => 'required|string|lowercase|email|max:255|unique:'.User::class,
            'phone' => 'nullable|string|max:20|unique:'.User::class,
            'password' => ['required', 'confirmed', Rules\Password::defaults()],
        ]);

        $title = MasterTitle::firstOrCreate(
            ['name' => 'Bpk.'],
            ['gender' => 'pria', 'description' => 'Bapak'],
        );

        $identityType = MasterIdentityType::firstOrCreate(
            ['name' => 'KTP'],
            ['description' => 'Kartu Tanda Penduduk'],
        );

        $user = User::create([
            'title_id' => $title->id,
            'name' => $validated['name'],
            'email' => $validated['email'],
            'phone' => $validated['phone'] ?? '08'.Str::padLeft((string) random_int(0, 9999999999), 10, '0'),
            'identity_type_id' => $identityType->id,
            'identity_number' => '7371'.Str::padLeft((string) random_int(0, 999999999999), 12, '0'),
            'password' => Hash::make($validated['password']),
        ]);

        event(new Registered($user));

        Auth::login($user);

        return to_route('admin.dashboard');
    }
}
