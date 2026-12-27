<?php

namespace Database\Factories;

use App\Models\MasterIdentityType;
use App\Models\MasterTitle;
use App\Models\User;
use Illuminate\Database\Eloquent\Factories\Factory;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

/**
 * @extends Factory<User>
 */
class UserFactory extends Factory
{
    /**
     * The current password being used by the factory.
     */
    protected static ?string $password;

    /**
     * Define the model's default state.
     *
     * @return array<string, mixed>
     */
    public function definition(): array
    {
        $title = MasterTitle::firstOrCreate(
            ['name' => 'Bpk.'],
            ['gender' => 'pria', 'description' => 'Bapak'],
        );

        $identityType = MasterIdentityType::firstOrCreate(
            ['name' => 'KTP'],
            ['description' => 'Kartu Tanda Penduduk'],
        );

        return [
            'title_id' => $title->id,
            'name' => fake()->name(),
            'email' => fake()->unique()->safeEmail(),
            'phone' => fake()->unique()->numerify('08##########'),
            'identity_type_id' => $identityType->id,
            'identity_number' => fake()->unique()->numerify('7371############'),
            'email_verified_at' => now(),
            'password' => static::$password ??= Hash::make('password'),
            'remember_token' => Str::random(10),
        ];
    }

    /**
     * Indicate that the model's email address should be unverified.
     */
    public function unverified(): static
    {
        return $this->state(fn (array $attributes) => [
            'email_verified_at' => null,
        ]);
    }
}
